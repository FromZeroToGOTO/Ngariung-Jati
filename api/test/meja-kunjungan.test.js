/**
 * Tes manajemen meja dan kunjungan (kontrak API kelompok B):
 *   GET /sessions/active, PATCH /sessions/:id/finish, PATCH /tables/:id/status, GET /tables/qr
 *
 * Yang diuji:
 *   - hak akses per peran (401 / 403)
 *   - daftar kunjungan aktif: meja utama dulu, pesanan batal tidak dihitung, status tagihan
 *   - selesaikan kunjungan: ditolak kalau tagihan belum lunas, meja langsung kosong dan lepas gabungan,
 *     antrean hadir_sebagian ikut ditutup, kabar real-time ke kasir dan penerima tamu
 *   - status meja hanya kosong <-> perlu_dibersihkan (tetap ada untuk meja lama yang masih perlu dibersihkan)
 *   - link QR meja memakai WEB_PUBLIC_URL tanpa membocorkan qr_token sebagai field
 *
 * Data uji: akun mk_*, meja MK*, menu "Uji MK", nomor HP 62899955..., semuanya dihapus di akhir.
 * Meja lain di database laptopmu tidak diubah.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.WEB_PUBLIC_URL = 'https://sumping.contoh/';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9'; // layanan AI "mati": tidak dipakai di sini

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const MEJA_UJI = [
  { nomor: 'MK1', area: 'indoor', kapasitas: 4 },
  { nomor: 'MK2', area: 'indoor', kapasitas: 4 },
  { nomor: 'MK3', area: 'saung', kapasitas: 6 },
  { nomor: 'MK9', area: 'saung', kapasitas: 4, aktif: false },
];
const PREFIX_HP = '62899955';
const tiket = {};
const meja = {}; // nomor -> { id, qr_token }
let idVarian;
let server;
let realtime;
let alamat;
const semuaSoket = [];

const token = () => crypto.randomBytes(24).toString('base64url');

const hapusDataUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'MK%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('payments').whereIn('bill_id', db('bills').whereIn('dining_session_id', idKunjungan).select('id')).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('tables').where('nomor', 'like', 'MK%').update({ gabung_dengan: null, status: 'kosong' });
  await db('tables').where('nomor', 'like', 'MK%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji MK%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji MK%').del();
  await db('users').where('username', 'like', 'mk\\_%').del();
};

/** Bersihkan kunjungan uji di antara tes, meja kembali kosong */
const kosongkan = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'MK%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('payments').whereIn('bill_id', db('bills').whereIn('dining_session_id', idKunjungan).select('id')).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('tables').where('nomor', 'like', 'MK%').update({ gabung_dengan: null, status: 'kosong' });
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `MK ${peran}`, username: `mk_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) {
    tiket[peran] = jwt.sign({ peran, mfa: true }, env.jwtSecret, { subject: String(id), expiresIn: '1h' });
  }

  const baris = await db('tables')
    .insert(MEJA_UJI.map((m) => ({ ...m, qr_token: `mkqr${token()}` })))
    .returning(['id', 'nomor', 'qr_token']);
  for (const m of baris) meja[m.nomor] = m;

  const [menu] = await db('menu_items')
    .insert({ nama: 'Uji MK Liwet', kategori: 'makanan', kelas_masak: 'normal' })
    .returning('id');
  [{ id: idVarian }] = await db('menu_variants')
    .insert({ menu_item_id: menu.id, nama: 'Reguler', harga: 15000 })
    .returning('id');

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(kosongkan);

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await hapusDataUji();
  await db.destroy();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const penerima = sebagai('penerima_tamu');

/** Dudukkan lewat API, mengembalikan id kunjungan */
const dudukkan = async (nomorMeja, jumlahOrang, ubahan = {}) => {
  const res = await penerima.post('/sessions', {
    table_ids: nomorMeja.map((n) => meja[n].id),
    jumlah_orang: jumlahOrang,
    ...ubahan,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.id;
};

/** Pesanan berisi satu menu. batalPesanan / batalItem membuat status batal sesuai constraint */
const buatPesanan = async (idKunjungan, { batalPesanan = false, batalItem = false } = {}) => {
  const sekarang = db.fn.now();
  const [pesanan] = await db('orders')
    .insert({
      dining_session_id: idKunjungan,
      sumber: 'waiters',
      status: batalPesanan ? 'dibatalkan' : 'diterima',
      waktu_masuk_dapur: sekarang,
      ...(batalPesanan && { waktu_batal: sekarang, alasan_batal: 'uji batal' }),
    })
    .returning('id');
  await db('order_items').insert({
    order_id: pesanan.id,
    menu_variant_id: idVarian,
    nama_menu: 'Uji MK Liwet',
    nama_varian: 'Reguler',
    harga_satuan: 15000,
    jumlah: 2,
    ...(batalItem && { dibatalkan: true, waktu_batal: sekarang, alasan_batal: 'uji batal' }),
  });
};

let urutTagihan = 0;
const buatTagihan = async (idKunjungan, status) => {
  urutTagihan += 1;
  const [tagihan] = await db('bills')
    .insert({
      dining_session_id: idKunjungan,
      nomor: `INV-20261128-${String(9000 + urutTagihan)}`,
      total: 30000,
      metode_split: 'tidak_dibagi',
      jumlah_bagian: 1,
      status,
      ...(status === 'lunas' && { waktu_lunas: db.fn.now() }),
    })
    .returning('id');
  // Tagihan belum lunas yang berlaku punya bagian aktif (tanpa bagian = dibuka ulang, dihitung belum ada tagihan)
  if (status === 'belum_lunas') {
    await db('payments').insert({ bill_id: tagihan.id, bagian_ke: 1, jumlah: 30000, kode_referensi: `SIM-QR-MKUJI${urutTagihan}` });
  }
};

const statusMeja = async (nomor) => db('tables').where({ nomor }).first('status', 'gabung_dengan');

const hp = (auth) =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(socket);
    socket.once('connect', () => selesai(socket));
    socket.once('connect_error', gagal);
  });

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

// ------------------------------------------------------------------ hak akses

test('hak akses: tanpa login 401, peran yang tidak berhak 403', async () => {
  assert.equal((await request(app).get('/api/v1/sessions/active')).status, 401);
  assert.equal((await request(app).patch(`/api/v1/tables/${meja.MK1.id}/status`).send({ status: 'kosong' })).status, 401);

  const kasus = [
    ['dapur', 'get', '/sessions/active'],
    ['dapur', 'patch', '/sessions/1/finish'],
    ['dapur', 'patch', `/tables/${meja.MK1.id}/status`, { status: 'kosong' }],
    ['kasir', 'patch', `/tables/${meja.MK1.id}/status`, { status: 'kosong' }],
    ['penerima_tamu', 'get', '/tables/qr'],
    ['waiters', 'get', '/tables/qr'],
  ];
  for (const [peran, cara, url, body] of kasus) {
    const res = await sebagai(peran)[cara](url, body);
    assert.equal(res.status, 403, `${peran} ${cara} ${url}`);
  }
  for (const peran of ['penerima_tamu', 'waiters', 'kasir', 'manager']) {
    assert.equal((await sebagai(peran).get('/sessions/active')).status, 200, peran);
  }
  // Waiters boleh mengosongkan meja (30 Nov): lolos hak akses, lalu 404 karena kunjungannya tidak ada
  assert.equal((await sebagai('waiters').patch('/sessions/999999999/finish')).status, 404);
});

// ------------------------------------------------------------------ GET /sessions/active

test('kunjungan aktif: meja utama dulu, pesanan batal tidak dihitung, status tagihan', async () => {
  const gabung = await dudukkan(['MK1', 'MK2'], 7);
  const saung = await dudukkan(['MK3'], 2);
  await buatPesanan(gabung);
  await buatPesanan(gabung, { batalPesanan: true });

  const ambil = async () => {
    const res = await sebagai('kasir').get('/sessions/active');
    assert.equal(res.status, 200);
    return res.body.data.items.filter((k) => [gabung, saung].includes(k.id));
  };

  const [a, b] = await ambil();
  assert.deepEqual(Object.keys(a).sort(), [
    'bisa_pesan',
    'durasi_menit',
    'id',
    'jumlah_orang',
    'jumlah_pesanan',
    'meja',
    'panggil_pelayan',
    'pesanan_belum_disajikan',
    'pin',
    'pre_order_menunggu',
    'status_tagihan',
    'waktu_duduk',
    'waktu_lunas',
  ]);
  assert.match(a.pin, /^\d{4}$/, 'PIN meja untuk disampaikan staf ke tamu');
  assert.equal(a.panggil_pelayan, null, 'tidak sedang memanggil pelayan');
  assert.equal(a.pin, (await db('dining_sessions').where({ id: a.id }).first('pin')).pin);
  assert.equal(a.id, gabung, 'yang duduk lebih dulu di atas');
  assert.deepEqual(
    a.meja.map((m) => m.nomor),
    ['MK1', 'MK2'],
  );
  assert.equal(a.jumlah_orang, 7);
  assert.equal(a.jumlah_pesanan, 1);
  assert.equal(a.pesanan_belum_disajikan, 1, 'pesanan diterima belum disajikan, pesanan batal tidak dihitung');
  assert.equal(a.durasi_menit, 0);
  assert.equal(a.status_tagihan, 'belum_ada');
  assert.equal(a.waktu_lunas, null, 'belum lunas');
  assert.deepEqual(
    b.meja.map((m) => m.nomor),
    ['MK3'],
  );
  assert.equal(b.jumlah_pesanan, 0);
  assert.equal(b.pesanan_belum_disajikan, 0);

  await db('orders')
    .where({ dining_session_id: gabung, status: 'diterima' })
    .update({ status: 'disajikan', waktu_dimasak: db.fn.now(), waktu_siap: db.fn.now(), waktu_disajikan: db.fn.now() });
  assert.equal((await ambil())[0].pesanan_belum_disajikan, 0, 'semua sudah disajikan: tagihan bisa dibuat');

  assert.equal(a.bisa_pesan, true);
  await buatTagihan(gabung, 'belum_lunas');
  assert.equal((await ambil())[0].status_tagihan, 'belum_lunas');
  assert.equal((await ambil())[0].bisa_pesan, true, 'belum ada yang dibayar: pesanan tambahan membuka ulang tagihan');
  await db('bills').where({ dining_session_id: gabung }).update({ status: 'lunas', waktu_lunas: db.fn.now() });
  assert.equal((await ambil())[0].status_tagihan, 'lunas');
  assert.equal((await ambil())[0].bisa_pesan, false);
});

// ------------------------------------------------------------------ PATCH /sessions/:id/finish

test('selesaikan kunjungan tanpa pesanan: meja langsung kosong, tidak bisa diselesaikan dua kali', async () => {
  const id = await dudukkan(['MK3'], 2);
  const res = await penerima.patch(`/sessions/${id}/finish`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.id, id);
  assert.equal(res.body.data.status, 'selesai');
  assert.ok(!Number.isNaN(Date.parse(res.body.data.waktu_selesai)));
  assert.deepEqual(res.body.data.meja, [{ id: meja.MK3.id, nomor: 'MK3' }]);
  assert.deepEqual(await statusMeja('MK3'), { status: 'kosong', gabung_dengan: null });

  const lagi = await penerima.patch(`/sessions/${id}/finish`);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Kunjungan sudah selesai');
  assert.equal((await penerima.patch('/sessions/999999999/finish')).status, 404);
  assert.equal((await penerima.patch('/sessions/abc/finish')).status, 400);
});

test('selesaikan kunjungan: ditolak sampai tagihan lunas, lalu semua meja gabungan dilepas', async () => {
  const id = await dudukkan(['MK1', 'MK2'], 6);
  await buatPesanan(id);

  const tanpaTagihan = await sebagai('kasir').patch(`/sessions/${id}/finish`);
  assert.equal(tanpaTagihan.status, 409);
  assert.equal(tanpaTagihan.body.message, 'Tagihan belum lunas');

  await buatTagihan(id, 'belum_lunas');
  assert.equal((await sebagai('kasir').patch(`/sessions/${id}/finish`)).status, 409);
  assert.equal((await statusMeja('MK2')).status, 'terisi', 'yang ditolak tidak mengubah meja');

  await db('bills').where({ dining_session_id: id }).update({ status: 'lunas', waktu_lunas: db.fn.now() });
  const res = await sebagai('kasir').patch(`/sessions/${id}/finish`);
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.body.data.meja.map((m) => m.nomor),
    ['MK1', 'MK2'],
  );
  for (const nomor of ['MK1', 'MK2']) {
    assert.deepEqual(await statusMeja(nomor), { status: 'kosong', gabung_dengan: null }, nomor);
  }
});

test('selesaikan kunjungan: pesanan atau menu yang semuanya dibatalkan tidak perlu tagihan', async () => {
  const a = await dudukkan(['MK1'], 2);
  await buatPesanan(a, { batalPesanan: true });
  assert.equal((await penerima.patch(`/sessions/${a}/finish`)).status, 200);

  const b = await dudukkan(['MK3'], 2);
  await buatPesanan(b, { batalItem: true });
  assert.equal((await penerima.patch(`/sessions/${b}/finish`)).status, 200);
});

test('selesaikan kunjungan: antrean yang masih hadir sebagian ikut ditutup', async () => {
  const [antrean] = await db('queue_entries')
    .insert({
      nomor: 9955,
      nama: 'Uji MK',
      no_hp: `${PREFIX_HP}000001`,
      jumlah_orang: 5,
      status: 'dipanggil',
      waktu_dipanggil: db.fn.now(),
      token: token(),
    })
    .returning('id');
  const id = await dudukkan(['MK3'], 3, { queue_entry_id: antrean.id });
  assert.equal((await db('queue_entries').where({ id: antrean.id }).first()).status, 'hadir_sebagian');

  assert.equal((await penerima.patch(`/sessions/${id}/finish`)).status, 200);
  const akhir = await db('queue_entries').where({ id: antrean.id }).first('status', 'jumlah_hadir');
  assert.deepEqual(akhir, { status: 'duduk', jumlah_hadir: 3 }, 'catatan 3 orang yang datang tetap ada');
});

test('selesaikan kunjungan: kabar real-time ke kasir (kunjungan:selesai) dan penerima tamu (meja:berubah)', async () => {
  const id = await dudukkan(['MK1', 'MK2'], 6);
  const kasir = await hp({ token: tiket.kasir });
  const penerimaTamu = await hp({ token: tiket.penerima_tamu });

  const kabarKasir = tungguEvent(kasir, 'kunjungan:selesai', (isi) => isi.id === id);
  const kabarMeja = tungguEvent(penerimaTamu, 'meja:berubah', (isi) => isi.nomor === 'MK2');
  assert.equal((await penerima.patch(`/sessions/${id}/finish`)).status, 200);

  const selesai = await kabarKasir;
  assert.deepEqual(
    selesai.meja.map((m) => m.nomor),
    ['MK1', 'MK2'],
  );
  assert.ok(selesai.waktu_selesai);
  const mejaBaru = await kabarMeja;
  assert.equal(mejaBaru.status, 'kosong');
  assert.equal(mejaBaru.gabung_dengan, null);
  assert.equal('qr_token' in mejaBaru, false);
});

// ------------------------------------------------------------------ PATCH /tables/:id/status

test('status meja: hanya kosong <-> perlu dibersihkan', async () => {
  const waiters = sebagai('waiters');
  const ubah = (nomor, status, oleh = waiters) => oleh.patch(`/tables/${meja[nomor].id}/status`, { status });

  const kotor = await ubah('MK1', 'perlu_dibersihkan');
  assert.equal(kotor.status, 200);
  assert.deepEqual(kotor.body.data, {
    id: meja.MK1.id,
    nomor: 'MK1',
    area: 'indoor',
    kapasitas: 4,
    status: 'perlu_dibersihkan',
    gabung_dengan: null,
  });

  const lagi = await ubah('MK1', 'perlu_dibersihkan');
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Meja MK1 sudah ditandai perlu dibersihkan');

  const bersih = await ubah('MK1', 'kosong', penerima);
  assert.equal(bersih.status, 200);
  assert.equal(bersih.body.data.status, 'kosong');
  assert.equal((await ubah('MK1', 'kosong')).body.message, 'Meja MK1 sudah kosong');

  await dudukkan(['MK2'], 2);
  const dipakai = await ubah('MK2', 'perlu_dibersihkan');
  assert.equal(dipakai.status, 409);
  assert.equal(dipakai.body.message, 'Meja MK2 sedang dipakai');

  const terisi = await ubah('MK3', 'terisi');
  assert.equal(terisi.status, 400, 'terisi hanya lewat POST /sessions');
  assert.equal(terisi.body.errors[0].field, 'status');

  assert.equal((await ubah('MK9', 'perlu_dibersihkan')).status, 404, 'meja nonaktif');
  assert.equal((await waiters.patch('/tables/999999999/status', { status: 'kosong' })).status, 404);
});

// ------------------------------------------------------------------ GET /tables/qr

test('link QR meja: WEB_PUBLIC_URL + /m/ + qr_token, hanya meja aktif', async () => {
  const res = await sebagai('manager').get('/tables/qr');
  assert.equal(res.status, 200);
  const uji = res.body.data.items.filter((m) => m.nomor.startsWith('MK'));
  assert.deepEqual(uji, [
    { nomor: 'MK1', area: 'indoor', kapasitas: 4, url: `https://sumping.contoh/m/${meja.MK1.qr_token}` },
    { nomor: 'MK2', area: 'indoor', kapasitas: 4, url: `https://sumping.contoh/m/${meja.MK2.qr_token}` },
    { nomor: 'MK3', area: 'saung', kapasitas: 6, url: `https://sumping.contoh/m/${meja.MK3.qr_token}` },
  ]);
});
