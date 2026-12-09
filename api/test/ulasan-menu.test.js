/**
 * Tes ulasan dan rating per menu (kontrak API, 30 Nov 2026):
 *   POST /public/sessions/:token/menu-reviews, GET /public/menu/:id/reviews, field `rating` di GET /public/menu,
 *   field `menu_bisa_diulas` di GET /public/sessions/:token
 *
 * Yang diuji:
 *   - belum lunas 409; setelah lunas hanya menu yang dipesan dan tidak dibatalkan yang bisa diulas
 *   - bintang saja (tanpa teks) boleh; teks dirapikan; status_analisis menunggu / tanpa_ulasan
 *   - menu yang sama tidak bisa diulas dua kali (409), menu di luar pesanan 400, isi salah 400
 *   - rata-rata bintang di menu; teks ulasan publik tanpa data kunjungan; ulasan disembunyikan tidak dihitung
 *   - lewat 24 jam setelah lunas 409
 *   - sentimen oleh AI di belakang layar: hanya ulasan berteks yang dikirim (nama menu, bintang, teks); AI mati atau
 *     jawaban di luar kontrak -> `gagal`, dicoba ulang pengecek berkala, paling banyak 3 percobaan
 *   - manager: GET /menu-reviews (ringkasan per menu, filter) dan PATCH /menu-reviews/:id/hidden (sembunyikan /
 *     tampilkan lagi); hanya manager
 *
 * Layanan AI diganti server tiruan. Data uji: meja UL*, menu "Uji UL", akun ul_*, dihapus di akhir.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// ----- Layanan AI tiruan (jalan sebelum modul aplikasi dimuat, karena env dibaca saat import) -----
const JAWABAN_AI = { sentimen: 'positif', skor_sentimen: 0.9, model_versi: 'uji-v1' };
const ai = { mode: 'ok', jawaban: JAWABAN_AI, permintaan: [] };
const serverAi = http.createServer((req, res) => {
  let isi = '';
  req.on('data', (potongan) => {
    isi += potongan;
  });
  req.on('end', () => {
    ai.permintaan.push({ url: req.url, kunci: req.headers['x-api-key'], body: JSON.parse(isi || '{}') });
    const kirim = (kode, body) =>
      res.writeHead(kode, { 'Content-Type': 'application/json' }).end(body === undefined ? '' : JSON.stringify(body));
    if (ai.mode === 'mati') kirim(502, { detail: 'Analisis ulasan menu gagal, coba lagi nanti' });
    else kirim(200, ai.jawaban);
  });
});
await new Promise((selesai) => serverAi.listen(0, selesai));

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = `http://localhost:${serverAi.address().port}`;
process.env.AI_SERVICE_API_KEY = 'kunci-uji';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { analisisUlasanTertunda, tungguAnalisisUlasan } = await import('../src/services/ulasan-menu.service.js');

const app = createApp();
let tiket;
let tiketKasir;
const meja = {}; // nomor -> id
const menu = {}; // kunci -> { id, varian }

const hapusKunjunganUji = async () => {
  const idKunjungan = db('dining_sessions').whereIn('table_id', db('tables').where('nomor', 'like', 'UL%').select('id')).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  const idTagihan = db('bills').whereIn('dining_session_id', idKunjungan).select('id');
  await db('menu_reviews').whereIn('dining_session_id', idKunjungan).del();
  await db('payments').whereIn('bill_id', idTagihan).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('id', idKunjungan).del();
  await db('tables').where('nomor', 'like', 'UL%').update({ status: 'kosong', gabung_dengan: null });
};

const hapusDataUji = async () => {
  await hapusKunjunganUji();
  await db('tables').where('nomor', 'like', 'UL%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji UL%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji UL%').del();
  await db('users').where('username', 'like', 'ul\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const [akun] = await db('users').insert({ nama: 'UL manager', username: 'ul_manager', password_hash: 'x', peran: 'manager' }).returning('id');
  tiket = jwt.sign({ peran: 'manager', mfa: true }, env.jwtSecret, { subject: String(akun.id), expiresIn: '1h' });
  const [kasir] = await db('users').insert({ nama: 'UL kasir', username: 'ul_kasir', password_hash: 'x', peran: 'kasir' }).returning('id');
  tiketKasir = jwt.sign({ peran: 'kasir', mfa: true }, env.jwtSecret, { subject: String(kasir.id), expiresIn: '1h' });

  const baris = await db('tables')
    .insert(['UL1', 'UL2'].map((nomor) => ({ nomor, area: 'indoor', kapasitas: 4, qr_token: `ulqr${crypto.randomBytes(24).toString('base64url')}` })))
    .returning(['id', 'nomor']);
  for (const m of baris) meja[m.nomor] = m.id;

  for (const [kunci, nama] of [
    ['ayam', 'Uji UL Ayam'],
    ['teh', 'Uji UL Teh'],
    ['belut', 'Uji UL Belut'],
    ['lain', 'Uji UL Lain'],
  ]) {
    const [m] = await db('menu_items').insert({ nama, kategori: 'makanan', kelas_masak: 'normal' }).returning('id');
    const v = await db('menu_variants')
      .insert([
        { menu_item_id: m.id, nama: 'Sedang', harga: 20000 },
        { menu_item_id: m.id, nama: 'Besar', harga: 30000 },
      ])
      .returning(['id', 'nama']);
    menu[kunci] = { id: m.id, varian: Object.fromEntries(v.map((x) => [x.nama, x.id])) };
  }
});

beforeEach(async () => {
  await tungguAnalisisUlasan();
  await hapusKunjunganUji();
  resetBatasPermintaan();
  Object.assign(ai, { mode: 'ok', jawaban: JAWABAN_AI, permintaan: [] });
});

after(async () => {
  await tungguAnalisisUlasan();
  await hapusDataUji();
  await db.destroy();
  serverAi.close();
});

const staf = (metode, url) => request(app)[metode](`/api/v1${url}`).set('Authorization', `Bearer ${tiket}`);

/**
 * Kunjungan di meja `nomor` dengan pesanan: Ayam (Sedang + Besar), Teh, dan Belut yang dibatalkan, semua disajikan.
 * lunas = true: tagihan dibuat lalu dibayar tunai. Mengembalikan { id, token }.
 */
const kunjunganBerpesanan = async (nomor, { lunas = true } = {}) => {
  const sesi = await staf('post', '/sessions').send({ table_ids: [meja[nomor]], jumlah_orang: 3 });
  assert.equal(sesi.status, 201, JSON.stringify(sesi.body));
  const pesan = await staf('post', '/orders').send({
    dining_session_id: sesi.body.data.id,
    items: [
      { menu_variant_id: menu.ayam.varian.Sedang, jumlah: 1 },
      { menu_variant_id: menu.ayam.varian.Besar, jumlah: 1 },
      { menu_variant_id: menu.teh.varian.Sedang, jumlah: 2 },
      { menu_variant_id: menu.belut.varian.Sedang, jumlah: 1 },
    ],
  });
  assert.equal(pesan.status, 201, JSON.stringify(pesan.body));
  const idPesanan = pesan.body.data.id;
  const belut = await db('order_items').where({ order_id: idPesanan, menu_variant_id: menu.belut.varian.Sedang }).first('id');
  assert.equal((await staf('patch', `/orders/${idPesanan}/items/${belut.id}/cancel`).send({ alasan_batal: 'Habis' })).status, 200);
  for (const status of ['siap_saji', 'disajikan']) {
    assert.equal((await staf('patch', `/orders/${idPesanan}/status`).send({ status })).status, 200, status);
  }
  if (lunas) {
    const tagihan = await staf('post', `/sessions/${sesi.body.data.id}/bill`).send({ metode_split: 'tidak_dibagi' });
    assert.equal(tagihan.status, 201, JSON.stringify(tagihan.body));
    const bayar = await staf('patch', `/payments/${tagihan.body.data.bagian[0].id}/pay`).send({ metode: 'tunai_kasir' });
    assert.equal(bayar.status, 200, JSON.stringify(bayar.body));
  }
  return sesi.body.data;
};

const ulas = (token, ulasan) => request(app).post(`/api/v1/public/sessions/${token}/menu-reviews`).send({ ulasan });
const lihat = async (token) => (await request(app).get(`/api/v1/public/sessions/${token}`)).body.data;
const ratingMenu = async (id) => {
  const res = await request(app).get('/api/v1/public/menu');
  return res.body.data.kategori.flatMap((k) => k.items).find((m) => m.id === id)?.rating;
};

test('belum lunas: tidak ada menu yang bisa diulas, kirim ulasan 409', async () => {
  const k = await kunjunganBerpesanan('UL1', { lunas: false });
  assert.deepEqual((await lihat(k.token)).menu_bisa_diulas, []);
  const res = await ulas(k.token, [{ menu_item_id: menu.ayam.id, rating: 5 }]);
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'Ulasan menu bisa diisi setelah pembayaran selesai');
});

test('setelah lunas: menu yang dipesan (sekali per menu, tanpa yang dibatalkan) bisa diulas, bintang saja boleh', async () => {
  const k = await kunjunganBerpesanan('UL1');
  assert.deepEqual((await lihat(k.token)).menu_bisa_diulas, [
    { menu_item_id: menu.ayam.id, nama: 'Uji UL Ayam' },
    { menu_item_id: menu.teh.id, nama: 'Uji UL Teh' },
  ]);

  const res = await ulas(k.token, [
    { menu_item_id: menu.ayam.id, rating: 5, ulasan: '  Ayamnya empuk banget  ' },
    { menu_item_id: menu.teh.id, rating: 3, ulasan: '' },
  ]);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, { jumlah: 2, pesan: 'Terima kasih atas ulasan menunya!' });

  // Analisis AI berjalan di belakang layar; hanya ulasan berteks yang dikirim, tanpa data kunjungan
  await tungguAnalisisUlasan();
  assert.equal(ai.permintaan.length, 1);
  const [kiriman] = ai.permintaan;
  assert.equal(kiriman.url, '/ai/menu-review/analyze');
  assert.equal(kiriman.kunci, 'kunci-uji');
  assert.deepEqual(Object.keys(kiriman.body).sort(), ['nama_menu', 'rating', 'review_id', 'ulasan']);
  assert.deepEqual([kiriman.body.nama_menu, kiriman.body.rating, kiriman.body.ulasan], ['Uji UL Ayam', 5, 'Ayamnya empuk banget']);

  const tersimpan = await db('menu_reviews').where({ dining_session_id: k.id }).orderBy('menu_item_id');
  assert.deepEqual(
    tersimpan.map((r) => [r.menu_item_id, r.rating, r.ulasan, r.status_analisis, r.sentimen, r.model_analisis, r.disembunyikan]),
    [
      [menu.ayam.id, 5, 'Ayamnya empuk banget', 'selesai', 'positif', 'uji-v1', false],
      [menu.teh.id, 3, null, 'tanpa_ulasan', null, null, false],
    ],
  );
  assert.deepEqual((await lihat(k.token)).menu_bisa_diulas, [], 'semua menu sudah diulas');
});

test('menu yang sudah diulas 409, menu di luar pesanan atau dibatalkan 400, isi salah 400', async () => {
  const k = await kunjunganBerpesanan('UL1');
  assert.equal((await ulas(k.token, [{ menu_item_id: menu.ayam.id, rating: 4 }])).status, 201);

  const lagi = await ulas(k.token, [{ menu_item_id: menu.ayam.id, rating: 1 }]);
  assert.equal(lagi.status, 409);
  assert.deepEqual(lagi.body.errors, [{ field: 'ulasan[0].menu_item_id', message: 'Uji UL Ayam sudah diulas' }]);

  for (const kunci of ['belut', 'lain']) {
    const res = await ulas(k.token, [{ menu_item_id: menu[kunci].id, rating: 4 }]);
    assert.equal(res.status, 400, kunci);
    assert.deepEqual(res.body.errors, [{ field: 'ulasan[0].menu_item_id', message: 'Menu ini tidak ada di pesananmu' }]);
  }
  const ditolakSemua = await ulas(k.token, [
    { menu_item_id: menu.teh.id, rating: 5 },
    { menu_item_id: menu.lain.id, rating: 5 },
  ]);
  assert.equal(ditolakSemua.status, 400);
  assert.equal(await db('menu_reviews').where({ dining_session_id: k.id, menu_item_id: menu.teh.id }).first(), undefined, 'satu salah, semua batal');

  const salah = [
    [],
    [{ menu_item_id: menu.teh.id, rating: 6 }],
    [{ menu_item_id: menu.teh.id, rating: 0 }],
    [{ menu_item_id: menu.teh.id }],
    [{ menu_item_id: menu.teh.id, rating: 4, ulasan: 'x'.repeat(501) }],
    [
      { menu_item_id: menu.teh.id, rating: 4 },
      { menu_item_id: menu.teh.id, rating: 5 },
    ],
  ];
  for (const isi of salah) assert.equal((await ulas(k.token, isi)).status, 400, JSON.stringify(isi));
  assert.equal((await ulas('bukan-token', [{ menu_item_id: menu.teh.id, rating: 4 }])).status, 404);
});

test('rating di menu dan teks ulasan publik; ulasan disembunyikan tidak dihitung dan tidak tampil', async () => {
  assert.equal(await ratingMenu(menu.ayam.id), null, 'belum ada ulasan');

  const satu = await kunjunganBerpesanan('UL1');
  const dua = await kunjunganBerpesanan('UL2');
  assert.equal((await ulas(satu.token, [{ menu_item_id: menu.ayam.id, rating: 5, ulasan: 'Enak' }])).status, 201);
  assert.equal((await ulas(dua.token, [{ menu_item_id: menu.ayam.id, rating: 2 }])).status, 201);
  assert.deepEqual(await ratingMenu(menu.ayam.id), { rata_rata: 3.5, jumlah: 2 });

  const publik = await request(app).get(`/api/v1/public/menu/${menu.ayam.id}/reviews`);
  assert.equal(publik.status, 200, JSON.stringify(publik.body));
  assert.deepEqual(publik.body.data.meta, { page: 1, limit: 10, total: 1 }, 'hanya yang berteks');
  const [item] = publik.body.data.items;
  assert.deepEqual(Object.keys(item).sort(), ['id', 'rating', 'ulasan', 'waktu'], 'tanpa data kunjungan atau meja');
  assert.deepEqual([item.rating, item.ulasan], [5, 'Enak']);

  await db('menu_reviews').where({ dining_session_id: satu.id }).update({ disembunyikan: true });
  assert.deepEqual(await ratingMenu(menu.ayam.id), { rata_rata: 2, jumlah: 1 });
  assert.equal((await request(app).get(`/api/v1/public/menu/${menu.ayam.id}/reviews`)).body.data.items.length, 0);

  assert.equal((await request(app).get('/api/v1/public/menu/999999999/reviews')).status, 404);
  assert.equal((await request(app).get(`/api/v1/public/menu/${menu.ayam.id}/reviews?limit=51`)).status, 400);
});

test('lewat 24 jam setelah lunas: tidak bisa diulas lagi', async () => {
  const k = await kunjunganBerpesanan('UL1');
  await db('bills')
    .where({ dining_session_id: k.id })
    .update({ waktu_lunas: db.raw("now() - interval '25 hours'"), waktu_dibuat: db.raw("now() - interval '26 hours'") });
  assert.deepEqual((await lihat(k.token)).menu_bisa_diulas, []);
  const res = await ulas(k.token, [{ menu_item_id: menu.teh.id, rating: 4 }]);
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'Batas waktu pengisian ulasan sudah lewat');
});

test('analisis AI: gagal atau jawaban di luar kontrak -> gagal, dicoba ulang pengecek berkala, maks 3 percobaan', async () => {
  ai.mode = 'mati';
  const k = await kunjunganBerpesanan('UL1');
  assert.equal((await ulas(k.token, [{ menu_item_id: menu.ayam.id, rating: 2, ulasan: 'Ayamnya alot' }])).status, 201);
  await tungguAnalisisUlasan();
  const { id } = await db('menu_reviews').where({ dining_session_id: k.id }).first('id');
  const baca = () => db('menu_reviews').where({ id }).first('status_analisis', 'percobaan_analisis', 'sentimen', 'model_analisis');
  assert.deepEqual(await baca(), { status_analisis: 'gagal', percobaan_analisis: 1, sentimen: null, model_analisis: null });

  // Label di luar kontrak (tidak ada sentimen "netral") tidak disimpan
  Object.assign(ai, { mode: 'ok', jawaban: { sentimen: 'netral', skor_sentimen: 0.5, model_versi: 'uji-v1' } });
  assert.deepEqual(await analisisUlasanTertunda({ hanyaId: [id] }), ['gagal']);

  ai.jawaban = { sentimen: 'negatif', skor_sentimen: 0.9, model_versi: 'uji-v1' };
  assert.deepEqual(await analisisUlasanTertunda({ hanyaId: [id] }), ['selesai']);
  assert.deepEqual(await baca(), { status_analisis: 'selesai', percobaan_analisis: 3, sentimen: 'negatif', model_analisis: 'uji-v1' });
  assert.deepEqual(await analisisUlasanTertunda({ hanyaId: [id] }), [], 'sudah selesai, tidak dikirim lagi');

  await db('menu_reviews').where({ id }).update({ status_analisis: 'gagal', sentimen: null });
  assert.deepEqual(await analisisUlasanTertunda({ hanyaId: [id] }), [], 'percobaan sudah 3, berhenti');
  assert.equal(ai.permintaan.length, 3);
});

test('manager: ringkasan per menu, filter, sembunyikan lalu tampilkan lagi; hanya manager', async () => {
  const satu = await kunjunganBerpesanan('UL1');
  const dua = await kunjunganBerpesanan('UL2');
  assert.equal(
    (await ulas(satu.token, [
      { menu_item_id: menu.ayam.id, rating: 5, ulasan: 'Enak' },
      { menu_item_id: menu.teh.id, rating: 3 },
    ])).status,
    201,
  );
  await tungguAnalisisUlasan();
  ai.jawaban = { sentimen: 'negatif', skor_sentimen: 0.9, model_versi: 'uji-v1' };
  assert.equal((await ulas(dua.token, [{ menu_item_id: menu.ayam.id, rating: 2, ulasan: 'Alot' }])).status, 201);
  await tungguAnalisisUlasan();

  const daftar = async (query = '') => {
    const res = await staf('get', `/menu-reviews${query}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };
  const ringkasanMenu = async (kunci) => (await daftar()).ringkasan.per_menu.find((m) => m.menu_item_id === menu[kunci].id);

  const semua = await daftar();
  assert.deepEqual(Object.keys(semua).sort(), ['items', 'meta', 'periode', 'ringkasan']);
  assert.deepEqual(await ringkasanMenu('ayam'), {
    menu_item_id: menu.ayam.id, nama: 'Uji UL Ayam', jumlah: 2, rata_rata: 3.5,
    positif: 1, negatif: 1, campuran: 0, belum_dianalisis: 0, tanpa_ulasan: 0, disembunyikan: 0,
  });
  assert.deepEqual(await ringkasanMenu('teh'), {
    menu_item_id: menu.teh.id, nama: 'Uji UL Teh', jumlah: 1, rata_rata: 3,
    positif: 0, negatif: 0, campuran: 0, belum_dianalisis: 0, tanpa_ulasan: 1, disembunyikan: 0,
  });

  const ayam = await daftar(`?menu_item_id=${menu.ayam.id}`);
  assert.deepEqual(ayam.meta, { page: 1, limit: 20, total: 2 });
  assert.deepEqual(
    ayam.items.map((u) => [u.nama_menu, u.rating, u.ulasan, u.sentimen, u.status_analisis, u.disembunyikan, u.meja]),
    [
      ['Uji UL Ayam', 2, 'Alot', 'negatif', 'selesai', false, ['UL2']],
      ['Uji UL Ayam', 5, 'Enak', 'positif', 'selesai', false, ['UL1']],
    ],
    'terbaru di atas',
  );
  assert.deepEqual(Object.keys(ayam.items[0]).sort(), [
    'disembunyikan', 'id', 'meja', 'menu_item_id', 'nama_menu', 'rating', 'sentimen', 'status_analisis', 'ulasan', 'waktu',
  ]);
  assert.deepEqual((await daftar(`?menu_item_id=${menu.ayam.id}&sentimen=negatif`)).items.map((u) => u.ulasan), ['Alot']);
  assert.deepEqual((await daftar(`?menu_item_id=${menu.teh.id}&sentimen=tanpa_ulasan`)).items.map((u) => u.rating), [3]);
  assert.deepEqual((await daftar(`?menu_item_id=${menu.ayam.id}&rating=5`)).items.map((u) => u.ulasan), ['Enak']);

  // Sembunyikan "Alot": tidak dihitung di ringkasan dan rating menu, tapi tetap terlihat manager
  const idAlot = ayam.items[0].id;
  const sembunyi = await staf('patch', `/menu-reviews/${idAlot}/hidden`).send({ disembunyikan: true });
  assert.equal(sembunyi.status, 200, JSON.stringify(sembunyi.body));
  assert.deepEqual(sembunyi.body.data, { id: idAlot, disembunyikan: true });
  assert.deepEqual(await ringkasanMenu('ayam'), {
    menu_item_id: menu.ayam.id, nama: 'Uji UL Ayam', jumlah: 1, rata_rata: 5,
    positif: 1, negatif: 0, campuran: 0, belum_dianalisis: 0, tanpa_ulasan: 0, disembunyikan: 1,
  });
  assert.deepEqual(await ratingMenu(menu.ayam.id), { rata_rata: 5, jumlah: 1 });
  assert.deepEqual((await daftar(`?menu_item_id=${menu.ayam.id}&tampil=disembunyikan`)).items.map((u) => u.ulasan), ['Alot']);
  assert.deepEqual((await daftar(`?menu_item_id=${menu.ayam.id}&tampil=terlihat`)).items.map((u) => u.ulasan), ['Enak']);

  // Tampilkan lagi
  assert.equal((await staf('patch', `/menu-reviews/${idAlot}/hidden`).send({ disembunyikan: false })).status, 200);
  assert.deepEqual(await ratingMenu(menu.ayam.id), { rata_rata: 3.5, jumlah: 2 });

  // Salah input, tidak ada, dan akses
  assert.equal((await staf('patch', '/menu-reviews/999999999/hidden').send({ disembunyikan: true })).status, 404);
  assert.equal((await staf('patch', `/menu-reviews/${idAlot}/hidden`).send({ disembunyikan: 'ya' })).status, 400);
  assert.equal((await staf('patch', `/menu-reviews/${idAlot}/hidden`).send({})).status, 400);
  assert.equal((await staf('get', '/menu-reviews?sentimen=netral')).status, 400);
  assert.equal((await staf('get', '/menu-reviews?tampil=rahasia')).status, 400);
  assert.equal((await request(app).get('/api/v1/menu-reviews')).status, 401);
  assert.equal((await request(app).get('/api/v1/menu-reviews').set('Authorization', `Bearer ${tiketKasir}`)).status, 403);
  assert.equal(
    (await request(app).patch(`/api/v1/menu-reviews/${idAlot}/hidden`).set('Authorization', `Bearer ${tiketKasir}`).send({ disembunyikan: true })).status,
    403,
  );
});

