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
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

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
const pesan = (nomor, body) => request(app).post(`/api/v1/public/tables/${meja[nomor].qr_token}/orders`).send(body);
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

test('scan QR: meja belum dibuka, lalu dibuka; meja tambahan diarahkan ke kunjungan meja utama', async () => {
  const belum = await scan('PS1');
  assert.equal(belum.status, 200);
  assert.deepEqual(belum.body.data, {
    meja: { nomor: 'PS1', area: 'indoor' },
    kunjungan: null,
    bisa_pesan: false,
    pesan: 'Meja belum dibuka. Silakan hubungi pelayan.',
  });

  const kunjungan = await bukaMeja(['PS1', 'PS2'], 6);
  const utama = (await scan('PS1')).body.data;
  assert.equal(utama.bisa_pesan, true);
  assert.equal(utama.kunjungan.token, kunjungan.token);
  assert.equal(utama.kunjungan.link_kunjungan, `/kunjungan/${kunjungan.token}`);
  assert.equal(utama.kunjungan.jumlah_orang, 6);
  const tambahan = (await scan('PS2')).body.data;
  assert.equal(tambahan.meja.nomor, 'PS2');
  assert.equal(tambahan.kunjungan.token, kunjungan.token, 'meja gabung menunjuk ke kunjungan yang sama');

  for (const qr of ['tidakada1234567890abc', 'bukan token!', 'a']) {
    const res = await request(app).get(`/api/v1/public/tables/${encodeURIComponent(qr)}`);
    assert.equal(res.status, 404, qr);
    assert.equal(res.body.message, 'QR meja tidak dikenali');
  }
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
    [{ items: [itemAyam(51)] }, 'items.0.jumlah'],
    [{ items: Array.from({ length: 31 }, () => itemAyam(1)) }, 'items'],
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

test('pesan dari QR: maksimal 5 pesanan per 5 menit per meja, meja lain tidak terpengaruh', async () => {
  await bukaMeja(['PS1']);
  await bukaMeja(['PS3']);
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
