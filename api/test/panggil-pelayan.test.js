/**
 * Tes panggil pelayan dari HP meja (kontrak API, 30 Nov 2026):
 *   POST /public/sessions/:token/call-waiter, PATCH /sessions/:id/call-waiter/handled, GET /waiter-calls
 *
 * Yang diuji:
 *   - panggilan baru 201 + kabar pelayan:dipanggil ke waiters dan HP meja; tampil di GET /sessions/active dan halaman kunjungan
 *   - menekan lagi saat belum ditangani: 200, waktu sama, tanpa kabar baru
 *   - ditangani: kabar pelayan:ditangani, waktu kembali null; ditangani lagi tetap 200 tanpa kabar; kasir 403
 *   - riwayat: panggilan yang sudah didatangi tetap tercatat (waktu dan nama waiters), terbaru di atas
 *   - token salah 404, kunjungan selesai 409, id tidak ada 404
 *   - batas 5 panggilan / 10 menit per kunjungan; token asal-asalan tidak dihitung
 *
 * Data uji: meja PP*, akun pp_*, dihapus di akhir.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');

const app = createApp();
const tiket = {};
const meja = {}; // nomor -> { id, qr_token }
let server;
let realtime;
let alamat;
const semuaSoket = [];

const hapusKunjunganUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'PP%').select('id');
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'PP%').update({ gabung_dengan: null, status: 'kosong' });
};

const hapusDataUji = async () => {
  await hapusKunjunganUji();
  await db('tables').where('nomor', 'like', 'PP%').del();
  await db('users').where('username', 'like', 'pp\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(['penerima_tamu', 'waiters', 'kasir'].map((peran) => ({ nama: `PP ${peran}`, username: `pp_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  const baris = await db('tables')
    .insert(['PP1', 'PP2'].map((nomor) => ({ nomor, area: 'indoor', kapasitas: 4, qr_token: `ppqr${crypto.randomBytes(24).toString('base64url')}` })))
    .returning(['id', 'nomor', 'qr_token']);
  for (const m of baris) meja[m.nomor] = m;

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await hapusKunjunganUji();
  resetBatasPermintaan();
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await hapusDataUji();
  await db.destroy();
});

/** Buka meja lewat penerima tamu (POST /sessions), mengembalikan { id, token, ... } */
const bukaMeja = async (nomor) => {
  const res = await request(app)
    .post('/api/v1/sessions')
    .set('Authorization', `Bearer ${tiket.penerima_tamu}`)
    .send({ table_ids: [meja[nomor].id], jumlah_orang: 4 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

const panggil = (token) => request(app).post(`/api/v1/public/sessions/${token}/call-waiter`);
const tangani = (id, peran = 'waiters') =>
  request(app).patch(`/api/v1/sessions/${id}/call-waiter/handled`).set('Authorization', `Bearer ${tiket[peran]}`);
const lihat = async (token) => (await request(app).get(`/api/v1/public/sessions/${token}`)).body.data;
const riwayat = (query = {}, peran = 'waiters') =>
  request(app).get('/api/v1/waiter-calls').query(query).set('Authorization', `Bearer ${tiket[peran]}`);
const aktifDi = async (id) => {
  const res = await request(app).get('/api/v1/sessions/active').set('Authorization', `Bearer ${tiket.waiters}`);
  return res.body.data.items.find((k) => k.id === id);
};

const hp = (auth) =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(socket);
    socket.once('connect', () => selesai(socket));
    socket.once('connect_error', gagal);
  });
const join = (socket, permintaan) => new Promise((selesai) => socket.emit('join', permintaan, selesai));
const tungguEvent = (socket, nama, syarat = () => true, batasMs = 3000) =>
  new Promise((selesai, gagal) => {
    const pewaktu = setTimeout(() => {
      socket.off(nama, cek);
      gagal(new Error(`event ${nama} tidak datang`));
    }, batasMs);
    function cek(isi) {
      if (!syarat(isi)) return;
      clearTimeout(pewaktu);
      socket.off(nama, cek);
      selesai(isi);
    }
    socket.on(nama, cek);
  });
/** Kumpulkan event selama `ms`, untuk memastikan TIDAK ada kabar yang dikirim */
const kumpulkan = (socket, nama, ms = 300) =>
  new Promise((selesai) => {
    const isi = [];
    const catat = (x) => isi.push(x);
    socket.on(nama, catat);
    setTimeout(() => {
      socket.off(nama, catat);
      selesai(isi);
    }, ms);
  });

test('panggil pelayan: 201, kabar ke waiters dan HP meja, tampil di daftar waiters dan halaman kunjungan', async () => {
  const kunjungan = await bukaMeja('PP1');
  assert.equal((await aktifDi(kunjungan.id)).panggil_pelayan, null);
  assert.equal((await lihat(kunjungan.token)).panggil_pelayan, null);

  const waiters = await hp({ token: tiket.waiters });
  const hpMeja = await hp({});
  assert.deepEqual(await join(hpMeja, { tipe: 'kunjungan', token: kunjungan.token }), { ok: true });

  const kabarWaiters = tungguEvent(waiters, 'pelayan:dipanggil', (x) => x.id === kunjungan.id);
  const kabarMeja = tungguEvent(hpMeja, 'pelayan:dipanggil');
  const res = await panggil(kunjungan.token);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const waktu = res.body.data.panggil_pelayan;
  assert.ok(!Number.isNaN(Date.parse(waktu)));

  const isi = await kabarWaiters;
  assert.deepEqual(isi.meja, ['PP1']);
  assert.equal(new Date(isi.waktu_panggil).toISOString(), new Date(waktu).toISOString());
  assert.equal((await kabarMeja).id, kunjungan.id);

  assert.equal(new Date((await aktifDi(kunjungan.id)).panggil_pelayan).toISOString(), new Date(waktu).toISOString());
  assert.equal(new Date((await lihat(kunjungan.token)).panggil_pelayan).toISOString(), new Date(waktu).toISOString());
});

test('panggil pelayan lagi sebelum ditangani: 200, waktu sama, tanpa kabar baru', async () => {
  const kunjungan = await bukaMeja('PP1');
  const pertama = await panggil(kunjungan.token);
  assert.equal(pertama.status, 201);

  const waiters = await hp({ token: tiket.waiters });
  const kabar = kumpulkan(waiters, 'pelayan:dipanggil');
  const kedua = await panggil(kunjungan.token);
  assert.equal(kedua.status, 200);
  assert.equal(kedua.body.data.panggil_pelayan, pertama.body.data.panggil_pelayan);
  assert.deepEqual(await kabar, [], 'waiters tidak dibanjiri');
});

test('ditangani: kabar ke waiters dan HP meja, waktu kembali null, bisa dipanggil lagi; tangani ulang 200 tanpa kabar', async () => {
  const kunjungan = await bukaMeja('PP1');
  await panggil(kunjungan.token);

  const waiters = await hp({ token: tiket.waiters });
  const hpMeja = await hp({});
  await join(hpMeja, { tipe: 'kunjungan', token: kunjungan.token });
  const kabarWaiters = tungguEvent(waiters, 'pelayan:ditangani', (x) => x.id === kunjungan.id);
  const kabarMeja = tungguEvent(hpMeja, 'pelayan:ditangani');

  const res = await tangani(kunjungan.id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, { id: kunjungan.id, panggil_pelayan: null });
  assert.deepEqual((await kabarWaiters).meja, ['PP1']);
  await kabarMeja;
  assert.equal((await aktifDi(kunjungan.id)).panggil_pelayan, null);
  assert.equal((await lihat(kunjungan.token)).panggil_pelayan, null);

  const kabarUlang = kumpulkan(waiters, 'pelayan:ditangani');
  assert.equal((await tangani(kunjungan.id)).status, 200, 'dua waiters menekan bersamaan tidak saling gagal');
  assert.deepEqual(await kabarUlang, []);

  assert.equal((await panggil(kunjungan.token)).status, 201, 'setelah ditangani, tamu bisa memanggil lagi');
});

test('hanya waiters dan manager yang menandai ditangani; kasir 403, tanpa login 401', async () => {
  const kunjungan = await bukaMeja('PP1');
  await panggil(kunjungan.token);
  assert.equal((await tangani(kunjungan.id, 'kasir')).status, 403);
  assert.equal((await request(app).patch(`/api/v1/sessions/${kunjungan.id}/call-waiter/handled`)).status, 401);
  assert.notEqual((await aktifDi(kunjungan.id)).panggil_pelayan, null, 'panggilan tetap menunggu');
});

test('token salah 404, kunjungan selesai 409, id tidak ada 404', async () => {
  assert.equal((await panggil('tokenyangtidakada')).status, 404);
  assert.equal((await panggil(crypto.randomBytes(24).toString('base64url'))).status, 404);
  assert.equal((await tangani(999999999)).status, 404);

  const kunjungan = await bukaMeja('PP2');
  await panggil(kunjungan.token);
  const selesai = await request(app)
    .patch(`/api/v1/sessions/${kunjungan.id}/finish`)
    .set('Authorization', `Bearer ${tiket.penerima_tamu}`);
  assert.equal(selesai.status, 200, JSON.stringify(selesai.body));

  const lagi = await panggil(kunjungan.token);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Kunjungan sudah selesai');
  assert.equal((await tangani(kunjungan.id)).status, 409);
  assert.equal((await lihat(kunjungan.token)).panggil_pelayan, null, 'kunjungan selesai tidak menampilkan panggilan');
});

test('batas 5 panggilan per 10 menit per kunjungan; meja lain dan token asal-asalan tidak terpengaruh', async () => {
  const satu = await bukaMeja('PP1');
  const dua = await bukaMeja('PP2');
  for (let i = 0; i < 10; i += 1) await panggil('bukan-token');

  for (let i = 0; i < 5; i += 1) assert.ok([200, 201].includes((await panggil(satu.token)).status));
  const keenam = await panggil(satu.token);
  assert.equal(keenam.status, 429);
  assert.equal(keenam.body.message, 'Terlalu sering memanggil pelayan, tunggu sebentar');

  assert.equal((await panggil(dua.token)).status, 201, 'meja lain punya jatah sendiri');
});

test('riwayat: panggilan yang sudah didatangi tetap tercatat dengan waktu dan nama waiters, terbaru di atas', async () => {
  const kunjungan = await bukaMeja('PP1');
  await panggil(kunjungan.token);
  await tangani(kunjungan.id);
  const kedua = await panggil(kunjungan.token);
  assert.equal(kedua.status, 201);

  const res = await riwayat();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const punyaUji = res.body.data.items.filter((x) => x.kunjungan_id === kunjungan.id);
  assert.equal(punyaUji.length, 2, 'dua panggilan, yang pertama tidak hilang setelah didatangi');

  const [baru, lama] = punyaUji;
  assert.deepEqual(baru.meja, ['PP1']);
  assert.equal(baru.waktu_ditangani, null, 'panggilan kedua masih menunggu');
  assert.equal(baru.ditangani_oleh, null);
  assert.equal(new Date(baru.waktu_panggil).toISOString(), new Date(kedua.body.data.panggil_pelayan).toISOString());
  assert.ok(lama.waktu_ditangani, 'panggilan pertama tercatat sudah didatangi');
  assert.equal(lama.ditangani_oleh, 'PP waiters');
  assert.ok(Number.isInteger(lama.lama_menunggu_menit) && lama.lama_menunggu_menit >= 0);
  assert.match(res.body.data.tanggal, /^\d{4}-\d{2}-\d{2}$/);
});

test('riwayat: tanggal lain kosong, tanggal salah 400, kasir 403', async () => {
  const kunjungan = await bukaMeja('PP1');
  await panggil(kunjungan.token);
  const kemarin = await riwayat({ tanggal: '2020-01-01' });
  assert.equal(kemarin.status, 200);
  assert.deepEqual(kemarin.body.data, { tanggal: '2020-01-01', items: [] });
  assert.equal((await riwayat({ tanggal: '2026-02-30' })).status, 400);
  assert.equal((await riwayat({}, 'kasir')).status, 403);
});
