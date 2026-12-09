/**
 * Tes pemesanan pelanggan lewat QR meja (kontrak API kelompok F):
 *   GET /public/tables/:qr_token, POST /public/tables/:qr_token/orders, GET /public/sessions/:token,
 *   POST /public/recommendations
 *
 * Yang diuji:
 *   - QR tidak membuat kunjungan; meja tambahan (gabung) diarahkan ke kunjungan meja utama
 *   - pesanan langsung masuk dapur, nama dan harga disalin, kabar pesanan:baru ke dapur (bentuk kartu KDS)
 *   - satu menu habis -> semua ditolak; meja belum dibuka, tagihan sudah dibuat, kunjungan selesai -> 409
 *   - batas 5 pesanan / 5 menit per MEJA (bukan per HP)
 *   - halaman kunjungan: yang batal tampil tetapi tidak dihitung, bisa_minta_tagihan, bisa_survei
 *   - rekomendasi: jawaban AI diperiksa ulang, cadangan saat AI mati
 *
 * Layanan AI diganti server tiruan. Data uji: meja PS*, menu "Uji PS", akun ps_*, dihapus di akhir.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

// ----- Layanan AI tiruan (harus jalan sebelum modul aplikasi dimuat) -----
const ai = { mode: 'ok', rekomendasi: [], permintaan: null };
const serverAi = http.createServer((req, res) => {
  let isi = '';
  req.on('data', (p) => {
    isi += p;
  });
  req.on('end', () => {
    ai.permintaan = { url: req.url, body: JSON.parse(isi || '{}') };
    if (ai.mode === 'mati') return res.writeHead(500).end();
    const jawaban = ai.mode === 'rusak' ? { saran: 'bukan kontrak' } : { rekomendasi: ai.rekomendasi, model_versi: 'dummy' };
    return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(jawaban));
  });
});
await new Promise((selesai) => serverAi.listen(0, selesai));

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = `http://localhost:${serverAi.address().port}`;
process.env.AI_SERVICE_API_KEY = 'kunci-uji';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { resetRekomendasi } = await import('../src/services/rekomendasi.service.js');

const app = createApp();
const token = () => crypto.randomBytes(24).toString('base64url');
const tiket = {};
const meja = {}; // nomor -> { id, qr_token }
const menu = {}; // kunci -> { id, varian: { nama: id } }
let server;
let realtime;
let alamat;
const semuaSoket = [];

const MENU_UJI = [
  { kunci: 'ayam', nama: 'Uji PS Ayam', andalan: true, varian: [{ nama: 'Sedang', harga: 30000 }, { nama: 'Besar', harga: 45000, tersedia: false }] },
  { kunci: 'nasi', nama: 'Uji PS Nasi', varian: [{ nama: 'Reguler', harga: 7000 }] },
  { kunci: 'belut', nama: 'Uji PS Belut', tersedia: false, varian: [{ nama: 'Reguler', harga: 20000 }] },
  { kunci: 'lama', nama: 'Uji PS Lama', aktif: false, varian: [{ nama: 'Reguler', harga: 9000 }] },
];

const hapusKunjunganUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'PS%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('surveys').whereIn('dining_session_id', idKunjungan).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'PS%').update({ gabung_dengan: null, status: 'kosong' });
};

const hapusDataUji = async () => {
  await hapusKunjunganUji();
  await db('tables').where('nomor', 'like', 'PS%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji PS%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji PS%').del();
  await db('users').where('username', 'like', 'ps\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(['penerima_tamu', 'dapur'].map((peran) => ({ nama: `PS ${peran}`, username: `ps_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  const baris = await db('tables')
    .insert(['PS1', 'PS2', 'PS3'].map((nomor) => ({ nomor, area: 'indoor', kapasitas: 4, qr_token: `psqr${token()}` })))
    .returning(['id', 'nomor', 'qr_token']);
  for (const m of baris) meja[m.nomor] = m;

  for (const { kunci, varian, ...m } of MENU_UJI) {
    const [b] = await db('menu_items').insert({ kategori: 'makanan', kelas_masak: 'normal', ...m }).returning('id');
    const v = await db('menu_variants')
      .insert(varian.map((x) => ({ menu_item_id: b.id, ...x })))
      .returning(['id', 'nama']);
    menu[kunci] = { id: b.id, varian: Object.fromEntries(v.map((x) => [x.nama, x.id])) };
  }

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await hapusKunjunganUji();
  resetBatasPermintaan();
  resetRekomendasi();
  ai.mode = 'ok';
  ai.rekomendasi = [];
  ai.permintaan = null;
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await new Promise((selesai) => serverAi.close(() => selesai()));
  await hapusDataUji();
  await db.destroy();
});

/** Buka meja lewat penerima tamu (POST /sessions), mengembalikan { id, token } */
const bukaMeja = async (nomor, jumlahOrang = 4) => {
  const res = await request(app)
    .post('/api/v1/sessions')
    .set('Authorization', `Bearer ${tiket.penerima_tamu}`)
    .send({ table_ids: nomor.map((n) => meja[n].id), jumlah_orang: jumlahOrang });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

const scan = (nomor) => request(app).get(`/api/v1/public/tables/${meja[nomor].qr_token}`);
const akses = (nomor, pin) => request(app).post(`/api/v1/public/tables/${meja[nomor].qr_token}/access`).send({ pin });
/** PIN yang pasti berbeda dari `pin` (PIN acak bisa kebetulan sama, 1 banding 10.000) */
const pinLain = (pin) => String((Number(pin) + 1) % 10_000).padStart(4, '0');
/** Token kunjungan aktif meja ini (yang didapat HP setelah memasukkan PIN), atau undefined kalau meja belum dibuka */
const tokenAktif = async (nomor) => {
  const m = await db('tables').where({ id: meja[nomor].id }).first('id', 'gabung_dengan');
  return (await db('dining_sessions').where({ table_id: m.gabung_dengan ?? m.id, status: 'aktif' }).first('token'))?.token;
};
const pesanDengan = (nomor, body) => request(app).post(`/api/v1/public/tables/${meja[nomor].qr_token}/orders`).send(body);
/** Pesan dari HP yang sudah memasukkan PIN meja: session_token = token kunjungan aktif meja itu */
const pesan = async (nomor, body) => pesanDengan(nomor, { ...body, session_token: await tokenAktif(nomor) });
const lihat = (t) => request(app).get(`/api/v1/public/sessions/${t}`);
const saran = (body) => request(app).post('/api/v1/public/recommendations').send(body);
const itemAyam = (jumlah = 1, ubah = {}) => ({ menu_variant_id: menu.ayam.varian.Sedang, jumlah, ...ubah });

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
const join = (socket, permintaan) => new Promise((selesai) => socket.emit('join', permintaan, selesai));

// ------------------------------------------------------------------ GET /public/tables/:qr_token

test('scan QR: tanpa token kunjungan; PIN dari penerima tamu membuka kunjungan, juga lewat meja tambahan', async () => {
  const belum = await scan('PS1');
  assert.equal(belum.status, 200);
  assert.deepEqual(belum.body.data, {
    meja: { nomor: 'PS1', area: 'indoor' },
    kunjungan_aktif: false,
    pesan: 'Meja belum dibuka. Silakan hubungi pelayan.',
  });

  const kunjungan = await bukaMeja(['PS1', 'PS2'], 6);
  assert.match(kunjungan.pin, /^\d{4}$/);
  const utama = (await scan('PS1')).body.data;
  assert.deepEqual(utama, { meja: { nomor: 'PS1', area: 'indoor' }, kunjungan_aktif: true }, 'token tidak dikirim tanpa PIN');

  const buka = await akses('PS1', kunjungan.pin);
  assert.equal(buka.status, 200, JSON.stringify(buka.body));
  assert.deepEqual(buka.body.data.meja, { nomor: 'PS1', area: 'indoor' });
  assert.equal(buka.body.data.kunjungan.token, kunjungan.token);
  assert.equal(buka.body.data.kunjungan.link_kunjungan, `/kunjungan/${kunjungan.token}`);
  assert.equal(buka.body.data.kunjungan.jumlah_orang, 6);
  const tambahan = await akses('PS2', kunjungan.pin);
  assert.equal(tambahan.body.data.meja.nomor, 'PS2');
  assert.equal(tambahan.body.data.kunjungan.token, kunjungan.token, 'meja gabung memakai PIN kunjungan meja utama');

  for (const qr of ['tidakada1234567890abc', 'bukan token!', 'a']) {
    const res = await request(app).get(`/api/v1/public/tables/${encodeURIComponent(qr)}`);
    assert.equal(res.status, 404, qr);
    assert.equal(res.body.message, 'QR meja tidak dikenali');
  }
});

test('akses PIN: salah 403 tanpa token, bukan 4 angka 400, meja belum dibuka 409, QR salah 404', async () => {
  const belum = await akses('PS3', '1234');
  assert.equal(belum.status, 409);
  assert.equal(belum.body.message, 'Meja belum dibuka. Silakan hubungi pelayan.');

  const { pin } = await bukaMeja(['PS1']);
  const salah = await akses('PS1', pinLain(pin));
  assert.equal(salah.status, 403);
  assert.equal(salah.body.message, 'PIN salah. Tanyakan PIN meja ke pelayan');
  assert.equal(salah.body.data, undefined, 'tanpa token kunjungan');

  for (const bentuk of ['123', '12345', 'abcd', '', ' 1234', 1234]) {
    const res = await akses('PS1', bentuk);
    assert.equal(res.status, 400, JSON.stringify(bentuk));
    assert.equal(res.body.message, 'Input tidak valid');
  }
  const qrSalah = await request(app).post('/api/v1/public/tables/tidakada1234567890abc/access').send({ pin: '1234' });
  assert.equal(qrSalah.status, 404);
  assert.equal((await akses('PS1', pin)).status, 200, 'PIN yang benar tetap bisa');
});

test('akses PIN: maksimal 5 percobaan per perangkat per meja dalam 10 menit, meja lain tidak terpengaruh', async () => {
  const k1 = await bukaMeja(['PS1']);
  const k3 = await bukaMeja(['PS3'], 2);
  for (let i = 0; i < 5; i += 1) assert.equal((await akses('PS1', pinLain(k1.pin))).status, 403);
  const keenam = await akses('PS1', k1.pin);
  assert.equal(keenam.status, 429, 'PIN benar pun ditolak setelah batas');
  assert.equal(keenam.body.message, 'Terlalu banyak percobaan PIN, tunggu beberapa menit');
  assert.ok(Number(keenam.headers['retry-after']) > 0);
  assert.equal((await akses('PS3', k3.pin)).status, 200, 'meja lain dari perangkat yang sama tetap bisa');
});

test('K3: tamu kunjungan sebelumnya tidak bisa membuka atau memesan untuk grup berikutnya di meja yang sama', async () => {
  const penerimaTamu = (cara, url) => request(app)[cara](`/api/v1${url}`).set('Authorization', `Bearer ${tiket.penerima_tamu}`);
  const lama = await bukaMeja(['PS1']);
  const tokenLama = (await akses('PS1', lama.pin)).body.data.kunjungan.token;
  assert.equal((await penerimaTamu('patch', `/sessions/${lama.id}/finish`)).status, 200);
  // Meja langsung kosong setelah kunjungan selesai (30 Nov), jadi grup berikutnya bisa langsung didudukkan

  const baru = await bukaMeja(['PS1'], 3);
  assert.notEqual(baru.token, tokenLama);
  const pinBaru = pinLain(lama.pin); // dipastikan beda dari PIN lama
  await db('dining_sessions').where({ id: baru.id }).update({ pin: pinBaru });

  // Tamu lama masih menyimpan link QR, token kunjungan, dan PIN lamanya
  assert.deepEqual((await scan('PS1')).body.data, { meja: { nomor: 'PS1', area: 'indoor' }, kunjungan_aktif: true });
  assert.equal((await akses('PS1', lama.pin)).status, 403, 'PIN lama tidak berlaku');
  for (const sessionToken of [tokenLama, undefined, 'tokenpalsu1234567890abc']) {
    const res = await pesanDengan('PS1', { items: [itemAyam()], session_token: sessionToken });
    assert.equal(res.status, 403, String(sessionToken));
    assert.equal(res.body.message, 'Scan QR di meja dan masukkan PIN dari pelayan untuk memesan');
  }
  assert.equal((await db('orders').where({ dining_session_id: baru.id })).length, 0, 'tidak ada pesanan yang masuk');

  // Grup baru dengan PIN dari penerima tamu bisa membuka dan memesan
  const tokenBaru = (await akses('PS1', pinBaru)).body.data.kunjungan.token;
  assert.equal(tokenBaru, baru.token);
  assert.equal((await pesanDengan('PS1', { items: [itemAyam()], session_token: tokenBaru })).status, 201);
});

// ------------------------------------------------------------------ POST /public/tables/:qr_token/orders

test('pesan dari QR: langsung masuk dapur, nama dan harga disalin, kabar ke dapur', async () => {
  await bukaMeja(['PS1', 'PS2'], 6);
  const dapur = await hp({ token: tiket.dapur });
  const kabar = tungguEvent(dapur, 'pesanan:baru', (isi) => isi.meja.includes('PS1'));

  const res = await pesan('PS2', {
    items: [itemAyam(2, { catatan: '  tidak pedas ' }), { menu_variant_id: menu.nasi.varian.Reguler, jumlah: 6 }],
    catatan: 'Sambalnya dipisah',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const data = res.body.data;
  assert.equal(data.meja, 'PS1', 'meja utama');
  assert.equal(data.status, 'diterima');
  assert.ok(data.waktu_masuk_dapur);
  assert.deepEqual(
    data.items.map(({ id: _id, ...i }) => i),
    [
      { nama_menu: 'Uji PS Ayam', nama_varian: 'Sedang', harga_satuan: 30000, jumlah: 2, subtotal: 60000, catatan: 'tidak pedas' },
      { nama_menu: 'Uji PS Nasi', nama_varian: 'Reguler', harga_satuan: 7000, jumlah: 6, subtotal: 42000, catatan: null },
    ],
  );
  assert.equal(data.total, 102000);

  const kartu = await kabar;
  assert.deepEqual(kartu.meja, ['PS1', 'PS2']);
  assert.equal(kartu.id, data.id);
  assert.equal(kartu.sumber, 'qr_meja');
  assert.equal(kartu.umur_menit, 0);
  assert.equal(kartu.terlambat, false);
  assert.equal(kartu.catatan, 'Sambalnya dipisah');
  assert.equal(kartu.items.length, 2);
  assert.equal('harga_satuan' in kartu.items[0], false, 'kartu dapur tanpa harga');

  const tersimpan = await db('orders').where({ id: data.id }).first();
  assert.equal(tersimpan.sumber, 'qr_meja');
  assert.equal(tersimpan.dicatat_oleh, null);
});

test('pesan dari QR: semua HP di meja itu dikabari pesanan:status, bukan hanya yang memesan', async () => {
  const kunjungan = await bukaMeja(['PS1', 'PS2'], 6);
  const hpTamu = [await hp({}), await hp({})];
  for (const s of hpTamu) assert.deepEqual(await join(s, { tipe: 'kunjungan', token: kunjungan.token }), { ok: true });
  const kabar = hpTamu.map((s) => tungguEvent(s, 'pesanan:status'));

  const res = await pesan('PS2', { items: [itemAyam()] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  for (const isi of await Promise.all(kabar)) {
    assert.deepEqual(isi, {
      id: res.body.data.id,
      meja: ['PS1', 'PS2'],
      status: 'diterima',
      waktu_dimasak: null,
      waktu_siap: null,
      waktu_disajikan: null,
    });
  }
});

test('pesan dari QR: satu menu habis -> semua ditolak dengan daftar yang habis', async () => {
  const { id } = await bukaMeja(['PS1']);
  const res = await pesan('PS1', {
    items: [
      itemAyam(1),
      { menu_variant_id: menu.ayam.varian.Besar, jumlah: 1 },
      { menu_variant_id: menu.belut.varian.Reguler, jumlah: 1 },
      { menu_variant_id: menu.lama.varian.Reguler, jumlah: 1 },
    ],
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'Beberapa menu sedang habis');
  assert.deepEqual(res.body.errors, [
    { field: 'items[1]', message: 'Uji PS Ayam (Besar) sedang habis' },
    { field: 'items[2]', message: 'Uji PS Belut sedang habis' },
    { field: 'items[3]', message: 'Uji PS Lama sedang habis' },
  ]);
  assert.equal((await db('orders').where({ dining_session_id: id }).count('* as n').first()).n, 0, 'tidak ada yang tersimpan');
});

test('pesan dari QR: validasi isi pesanan', async () => {
  await bukaMeja(['PS1']);
  const kasus = [
    [{}, 'items'],
    [{ items: [] }, 'items'],
    [{ items: [itemAyam(0)] }, 'items.0.jumlah'],
    [{ items: [itemAyam(1000)] }, 'items.0.jumlah'],
    [{ items: Array.from({ length: 201 }, () => itemAyam(1)) }, 'items'],
    [{ items: [itemAyam(1, { catatan: 'x'.repeat(201) })] }, 'items.0.catatan'],
    [{ items: [{ jumlah: 1 }] }, 'items.0.menu_variant_id'],
  ];
  for (const [body, field] of kasus) {
    const res = await pesan('PS1', body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
    assert.ok(res.body.errors.some((e) => e.field === field), `${field}: ${JSON.stringify(res.body.errors)}`);
  }
  const tidakAda = await pesan('PS1', { items: [{ menu_variant_id: 999999999, jumlah: 1 }] });
  assert.equal(tidakAda.status, 400);
  assert.deepEqual(tidakAda.body.errors, [{ field: 'items[0].menu_variant_id', message: 'Menu tidak ditemukan' }]);
});

test('pesan dari QR: rombongan besar boleh memesan lebih dari 30 baris dan 50 porsi (revisi 7 Des)', async () => {
  await bukaMeja(['PS1']);
  // Dulu dibatasi 30 baris dan 50 porsi per menu; sekarang 200 baris dan 999 porsi (CHECK migration 014)
  const items = Array.from({ length: 40 }, (_, i) => itemAyam(1, { catatan: `bungkus ${i + 1}` }));
  items[0] = itemAyam(999);
  const res = await pesan('PS1', { items });
  assert.equal(res.status, 201, JSON.stringify(res.body).slice(0, 200));
  const tersimpan = await db('order_items').where({ order_id: res.body.data.id }).orderBy('id').select('jumlah');
  assert.equal(tersimpan.length, 40);
  assert.equal(tersimpan[0].jumlah, 999);
});

test('pesan dari QR: meja belum dibuka, tagihan lunas, kunjungan selesai -> 409', async () => {
  const belum = await pesan('PS3', { items: [itemAyam()] });
  assert.equal(belum.status, 409);
  assert.equal(belum.body.message, 'Meja belum dibuka. Silakan hubungi pelayan.');

  // Tagihan yang belum dibayar justru dibuka ulang (tagihan.test.js); yang lunas menolak pesanan baru
  const { id } = await bukaMeja(['PS1']);
  assert.equal((await pesan('PS1', { items: [itemAyam()] })).status, 201);
  await db('bills').insert({
    dining_session_id: id,
    nomor: 'INV-20261128-8001',
    total: 30000,
    metode_split: 'tidak_dibagi',
    jumlah_bagian: 1,
    status: 'lunas',
    waktu_lunas: db.fn.now(),
  });
  const lunas = await pesan('PS1', { items: [itemAyam()] });
  assert.equal(lunas.status, 409);
  assert.equal(lunas.body.message, 'Tagihan sudah lunas, pesanan baru tidak bisa ditambahkan');

  const lain = await bukaMeja(['PS3'], 2);
  await request(app).patch(`/api/v1/sessions/${lain.id}/finish`).set('Authorization', `Bearer ${tiket.penerima_tamu}`);
  assert.equal((await pesan('PS3', { items: [itemAyam()] })).body.message, 'Meja belum dibuka. Silakan hubungi pelayan.');
});

test('pesan dari QR: maksimal 5 pesanan per 5 menit per kunjungan; permintaan tanpa PIN tidak menghabiskan jatah', async () => {
  await bukaMeja(['PS1']);
  await bukaMeja(['PS3']);
  for (let i = 0; i < 6; i += 1) {
    const palsu = await pesanDengan('PS1', { items: [itemAyam()], session_token: 'tokenpalsu1234567890abc' });
    assert.equal(palsu.status, 403, 'ditolak sebelum dihitung');
  }
  for (let i = 0; i < 5; i += 1) assert.equal((await pesan('PS1', { items: [itemAyam()] })).status, 201);
  const keenam = await pesan('PS1', { items: [itemAyam()] });
  assert.equal(keenam.status, 429);
  assert.equal(keenam.body.message, 'Terlalu banyak pesanan, tunggu sebentar');
  assert.ok(Number(keenam.headers['retry-after']) > 0);
  assert.equal((await pesan('PS3', { items: [itemAyam()] })).status, 201, 'meja lain dari HP yang sama tetap bisa');
});

// ------------------------------------------------------------------ GET /public/sessions/:token

test('halaman kunjungan: pesanan dan menu batal tampil tetapi tidak dihitung', async () => {
  const { id, token: t } = await bukaMeja(['PS1', 'PS2'], 5);
  const a = (await pesan('PS1', { items: [itemAyam(2), { menu_variant_id: menu.nasi.varian.Reguler, jumlah: 5 }] })).body.data;
  const b = (await pesan('PS1', { items: [itemAyam(1)] })).body.data;

  // Nasi di pesanan A dibatalkan per menu, pesanan B dibatalkan seluruhnya
  const sekarang = db.fn.now();
  await db('order_items').where({ id: a.items[1].id }).update({ dibatalkan: true, waktu_batal: sekarang, alasan_batal: 'Habis' });
  await db('orders').where({ id: b.id }).update({ status: 'dibatalkan', waktu_batal: sekarang, alasan_batal: 'Pelanggan berubah pikiran' });

  const res = await lihat(t);
  assert.equal(res.status, 200);
  const data = res.body.data;
  assert.deepEqual(data.meja, ['PS1', 'PS2']);
  assert.equal(data.status, 'aktif');
  assert.equal(data.jumlah_orang, 5);
  assert.equal(data.pesanan.length, 2);
  const [pa, pb] = data.pesanan;
  assert.equal(pa.total, 60000);
  assert.deepEqual(
    pa.items.map((i) => [i.nama_menu, i.dibatalkan, i.alasan_batal]),
    [
      ['Uji PS Ayam', false, undefined],
      ['Uji PS Nasi', true, 'Habis'],
    ],
  );
  assert.equal(pb.status, 'dibatalkan');
  assert.equal(pb.alasan_batal, 'Pelanggan berubah pikiran');
  assert.equal(pb.total, 0);
  assert.equal(data.total_sementara, 60000);
  assert.equal(data.status_tagihan, 'belum_ada');
  assert.equal(data.bisa_pesan, true);
  assert.equal(data.bisa_minta_tagihan, false, 'pesanan A belum disajikan');
  assert.equal(data.bisa_survei, false);

  await db('orders')
    .where({ id: a.id })
    .update({ status: 'disajikan', waktu_dimasak: sekarang, waktu_siap: sekarang, waktu_disajikan: sekarang });
  assert.equal((await lihat(t)).body.data.bisa_minta_tagihan, true, 'semua disajikan atau dibatalkan');

  await db('bills').insert({
    dining_session_id: id,
    nomor: 'INV-20261128-8002',
    total: 60000,
    metode_split: 'tidak_dibagi',
    jumlah_bagian: 1,
    status: 'lunas',
    waktu_lunas: sekarang,
  });
  const lunas = (await lihat(t)).body.data;
  assert.equal(lunas.status_tagihan, 'lunas');
  assert.equal(lunas.bisa_pesan, false);
  assert.equal(lunas.bisa_minta_tagihan, false);
  assert.equal(lunas.bisa_survei, true);

  for (const salah of ['tidakada1234567890abc', 'pendek']) {
    const r = await lihat(salah);
    assert.equal(r.status, 404);
    assert.equal(r.body.message, 'Kunjungan tidak ditemukan');
  }
});

// ------------------------------------------------------------------ pelanggan menghapus menu sendiri (1 Des)

test('pelanggan menghapus menu sendiri: hanya sebelum dimasak, alasan dari pilihan, hanya pesanan mejanya', async () => {
  const { token: t } = await bukaMeja(['PS1'], 4);
  const p = (await pesan('PS1', { items: [itemAyam(1), { menu_variant_id: menu.nasi.varian.Reguler, jumlah: 2 }] })).body.data;
  const [ayam, nasi] = p.items;
  const hapus = (token, idPesanan, idItem, alasan_batal) =>
    request(app).patch(`/api/v1/public/sessions/${token}/orders/${idPesanan}/items/${idItem}/cancel`).send({ alasan_batal });

  assert.equal((await hapus(t, p.id, nasi.id, 'Bosan')).status, 400, 'alasan harus dari pilihan');
  assert.equal((await hapus('tidakada1234567890abc', p.id, nasi.id, 'Salah pencet')).status, 404);

  const res = await hapus(t, p.id, nasi.id, 'Salah pencet');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.total_baru, 30000);
  const baris = await db('order_items').where({ id: nasi.id }).first('dibatalkan', 'dibatalkan_peran', 'dibatalkan_oleh', 'waktu_disampaikan');
  assert.equal(baris.dibatalkan, true);
  assert.equal(baris.dibatalkan_peran, 'pelanggan');
  assert.equal(baris.dibatalkan_oleh, null);
  assert.ok(baris.waktu_disampaikan, 'tidak masuk daftar "Perlu disampaikan" waiters');

  // Pesanan meja lain tidak bisa dihapus dengan token meja ini
  await bukaMeja(['PS3'], 2);
  const lain = (await pesan('PS3', { items: [itemAyam(1)] })).body.data;
  assert.equal((await hapus(t, lain.id, lain.items[0].id, 'Tidak jadi')).status, 404);

  // Sudah dimasak: diarahkan memanggil pelayan
  const dimasak = await request(app)
    .patch(`/api/v1/orders/${p.id}/status`)
    .set('Authorization', `Bearer ${tiket.dapur}`)
    .send({ status: 'dimasak' });
  assert.equal(dimasak.status, 200);
  const telat = await hapus(t, p.id, ayam.id, 'Tidak jadi');
  assert.equal(telat.status, 409);
  assert.equal(telat.body.message, 'Menu sudah mulai dimasak. Panggil pelayan kalau ingin membatalkannya');
});

// ------------------------------------------------------------------ POST /public/recommendations

test('rekomendasi AI: hanya menu yang bisa dipesan dan belum di keranjang, maksimal 5', async () => {
  ai.rekomendasi = [
    { menu_item_id: menu.ayam.id, menu_variant_id: menu.ayam.varian.Sedang, alasan: 'sudah di keranjang', skor: 0.9 },
    { menu_item_id: menu.belut.id, menu_variant_id: menu.belut.varian.Reguler, alasan: 'habis', skor: 0.9 },
    { menu_item_id: menu.ayam.id, menu_variant_id: menu.ayam.varian.Besar, alasan: 'ukuran habis', skor: 0.9 },
    { menu_item_id: menu.nasi.id, menu_variant_id: menu.nasi.varian.Reguler, alasan: '  Pas dengan ayam  ', skor: 0.8 },
    { menu_item_id: menu.nasi.id, menu_variant_id: menu.nasi.varian.Reguler, alasan: 'ganda', skor: 0.7 },
    { menu_item_id: 999999999, menu_variant_id: 1, alasan: 'tidak dikenal', skor: 0.6 },
  ];
  const res = await saran({ jumlah_orang: 4, keranjang: [menu.ayam.varian.Sedang], preferensi: ['pedas'] });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.sumber, 'ai');
  assert.deepEqual(res.body.data.items, [
    {
      menu_item_id: menu.nasi.id,
      nama: 'Uji PS Nasi',
      menu_variant_id: menu.nasi.varian.Reguler,
      nama_varian: 'Reguler',
      harga: 7000,
      alasan: 'Pas dengan ayam',
    },
  ]);

  const kirim = ai.permintaan.body;
  assert.equal(ai.permintaan.url, '/ai/recommend');
  assert.equal(kirim.jumlah_orang, 4);
  assert.deepEqual(kirim.keranjang, [{ menu_item_id: menu.ayam.id, menu_variant_id: menu.ayam.varian.Sedang, jumlah: 1 }]);
  const ayam = kirim.menu_tersedia.find((m) => m.menu_item_id === menu.ayam.id);
  assert.deepEqual(ayam.varian.map((v) => v.nama), ['Sedang'], 'ukuran habis tidak dikirim');
  assert.equal(kirim.menu_tersedia.some((m) => m.menu_item_id === menu.belut.id), false, 'menu habis tidak dikirim');
});

test('rekomendasi: AI mati atau jawabannya rusak -> cadangan favorit PIC lalu menu andalan', async () => {
  // Database laptop yang sudah di-seed punya menu favorit asli (Bakakak, Nila Bakar, ...) yang mengisi 5 saran
  // lebih dulu; di CI (tanpa seed) yang muncul menu andalan uji
  const FAVORIT = ['Bakakak Ayam Kampung', 'Nila Bakar', 'Cobek Belut', 'Karedok', 'Nila Cobek'];
  const favoritTersedia = await db('menu_items').whereIn('nama', FAVORIT).where({ aktif: true, tersedia: true }).pluck('nama');

  for (const mode of ['mati', 'rusak']) {
    resetRekomendasi();
    ai.mode = mode;
    const res = await saran({ keranjang: [menu.nasi.varian.Reguler] });
    assert.equal(res.status, 200);
    const { sumber, items } = res.body.data;
    assert.equal(sumber, 'cadangan', mode);
    assert.ok(items.length <= 5);
    assert.ok(!items.some((i) => ['Uji PS Nasi', 'Uji PS Belut', 'Uji PS Lama'].includes(i.nama)), 'bukan yang di keranjang atau habis');
    if (favoritTersedia.length === 0) {
      assert.deepEqual(
        items.map((i) => [i.nama, i.nama_varian, i.alasan]),
        [['Uji PS Ayam', 'Sedang', 'Menu andalan']],
        mode,
      );
    } else {
      assert.equal(items[0].alasan, 'Favorit pelanggan', mode);
      assert.ok(FAVORIT.includes(items[0].nama));
    }
  }
  assert.equal((await saran({ keranjang: ['x'] })).status, 400);
  assert.equal((await saran({ jumlah_orang: 0 })).status, 400);
});
