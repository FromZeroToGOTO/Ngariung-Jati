/**
 * Tes menu digital (kontrak API kelompok E) dan rekomendasi menu (kelompok F, POST /public/recommendations):
 *   daftar 53 menu per kategori, filter, varian ukuran, tandai habis per menu / per ukuran, menu tidak dijual,
 *   rekomendasi dari layanan AI (tiruan) beserta penyaringannya, dan cadangan saat AI gagal / lambat.
 *
 * Menu asli dari seed dipakai apa adanya; status tersedia/aktif dikembalikan seperti semula di akhir.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// ---------- Layanan AI tiruan (/ai/recommend) ----------
let modeAi = 'ok';
let permintaanAi = null;
let jawabanAi = () => ({ rekomendasi: [], model_versi: 'uji' });
const serverAi = http.createServer((req, res) => {
  let isi = '';
  req.on('data', (b) => (isi += b));
  req.on('end', () => {
    permintaanAi = JSON.parse(isi || '{}');
    if (modeAi === 'error') {
      res.writeHead(500).end('{}');
    } else if (modeAi === 'lambat') {
      setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(jawabanAi(permintaanAi))), 4000);
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(jawabanAi(permintaanAi)));
    }
  });
});
await new Promise((r) => serverAi.listen(0, '127.0.0.1', r));

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = `http://127.0.0.1:${serverAi.address().port}`;

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');

const app = createApp();
const tiket = {};
let simpanMenu = [];
let simpanVarian = [];
const menu = {}; // nama -> { id, varian: { nama: id } }

before(async () => {
  await db('users').where('username', 'like', 'sn\\_%').del();
  simpanMenu = await db('menu_items').select('id', 'tersedia', 'aktif');
  simpanVarian = await db('menu_variants').select('id', 'tersedia', 'aktif');

  const akun = await db('users')
    .insert(
      ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'].map((peran) => ({
        nama: `SN ${peran}`,
        username: `sn_${peran}`,
        password_hash: 'x',
        peran,
      })),
    )
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) {
    tiket[peran] = jwt.sign({ peran }, env.jwtSecret, { subject: String(id), expiresIn: '1h' });
  }

  const baris = await db('menu_items as m')
    .join('menu_variants as v', 'v.menu_item_id', 'm.id')
    .select('m.id', 'm.nama', 'v.id as id_varian', 'v.nama as varian');
  for (const b of baris) {
    menu[b.nama] ??= { id: b.id, varian: {} };
    menu[b.nama].varian[b.varian] = b.id_varian;
  }
});

/** Semua menu dan varian tersedia dan aktif (keadaan awal tiap tes) */
beforeEach(async () => {
  await db('menu_items').update({ tersedia: true, aktif: true });
  await db('menu_variants').update({ tersedia: true, aktif: true });
  resetBatasPermintaan();
  modeAi = 'ok';
  permintaanAi = null;
});

after(async () => {
  for (const m of simpanMenu) await db('menu_items').where({ id: m.id }).update({ tersedia: m.tersedia, aktif: m.aktif });
  for (const v of simpanVarian) await db('menu_variants').where({ id: v.id }).update({ tersedia: v.tersedia, aktif: v.aktif });
  await db('users').where('username', 'like', 'sn\\_%').del();
  await db.destroy();
  serverAi.close();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const publik = (url) => request(app).get(`/api/v1${url}`);
const minta = (body) => request(app).post('/api/v1/public/recommendations').send(body);
const semuaItem = (data) => data.kategori.flatMap((k) => k.items);
const cari = (data, nama) => semuaItem(data).find((m) => m.nama === nama);

test('GET /public/menu: 53 menu dalam 5 kategori, andalan di atas, varian urut harga, sesuai kontrak', async () => {
  const res = await publik('/public/menu');
  assert.equal(res.status, 200);
  const { kategori, diperbarui } = res.body.data;
  assert.deepEqual(
    kategori.map((k) => `${k.kategori}:${k.items.length}`),
    ['makanan:25', 'sambel:3', 'cemilan:2', 'aneka_gorengan:4', 'minuman:19'],
  );
  assert.ok(diperbarui);
  const pertama = kategori[0].items[0];
  assert.equal(pertama.nama, 'Bakakak Ayam Kampung');
  assert.equal(pertama.andalan, true);
  assert.deepEqual(Object.keys(pertama).sort(), [
    'andalan',
    'bisa_dipesan',
    'deskripsi',
    'foto_url',
    'harga_mulai',
    'id',
    'kategori',
    'nama',
    'satuan',
    'tag',
    'tersedia',
    'varian',
  ]);
  assert.deepEqual(
    pertama.varian.map((v) => [v.nama, v.harga, v.bisa_dipesan]),
    [
      ['Sedang', 120000, true],
      ['Besar', 125000, true],
    ],
  );
  assert.equal(pertama.harga_mulai, 120000);
  // Urut nama setelah menu andalan
  const namaMakanan = kategori[0].items.slice(1).map((m) => m.nama);
  assert.deepEqual(namaMakanan, [...namaMakanan].sort((a, b) => a.localeCompare(b)));
});

test('GET /public/menu: filter kategori, cari, tag; nilai salah 400', async () => {
  const minuman = await publik('/public/menu?kategori=minuman');
  assert.deepEqual(
    minuman.body.data.kategori.map((k) => `${k.kategori}:${k.items.length}`),
    ['minuman:19'],
  );
  const nila = await publik('/public/menu?cari=nila');
  assert.deepEqual(
    semuaItem(nila.body.data).map((m) => m.nama),
    ['Nila Bakar', 'Nila Cobek', 'Nila Goreng'],
  );
  const ayamGoreng = await publik('/public/menu?tag=ayam,goreng');
  assert.deepEqual(
    semuaItem(ayamGoreng.body.data).map((m) => m.nama),
    ['Ayam Goreng Bawang'],
  );
  assert.equal((await publik('/public/menu?kategori=pizza')).status, 400);
});

test('GET /menu (staf): wajib login, ada field aktif dan kelas_masak, ?aktif=semua menampilkan menu nonaktif', async () => {
  assert.equal((await request(app).get('/api/v1/menu')).status, 401);
  const res = await sebagai('dapur').get('/menu');
  assert.equal(res.status, 200);
  const bakakak = cari(res.body.data, 'Bakakak Ayam Kampung');
  assert.equal(bakakak.aktif, true);
  assert.equal(bakakak.kelas_masak, 'lama');

  await db('menu_items').where({ id: menu.Cimplung.id }).update({ aktif: false });
  assert.equal(cari((await publik('/public/menu')).body.data, 'Cimplung'), undefined);
  assert.equal(cari((await sebagai('dapur').get('/menu')).body.data, 'Cimplung'), undefined);
  assert.equal(cari((await sebagai('dapur').get('/menu?aktif=semua')).body.data, 'Cimplung').aktif, false);
});

test('habis satu menu (semua ukuran): pelanggan melihat bisa_dipesan false; bisa diaktifkan lagi', async () => {
  assert.equal((await sebagai('penerima_tamu').patch(`/menu/${menu['Cobek Belut'].id}/availability`, { tersedia: false })).status, 403);
  assert.equal((await sebagai('kasir').patch(`/menu/${menu['Cobek Belut'].id}/availability`, { tersedia: false })).status, 403);

  const habis = await sebagai('dapur').patch(`/menu/${menu['Cobek Belut'].id}/availability`, { tersedia: false });
  assert.equal(habis.status, 200);
  assert.deepEqual(habis.body.data, { id: menu['Cobek Belut'].id, nama: 'Cobek Belut', tersedia: false });

  const m = cari((await publik('/public/menu')).body.data, 'Cobek Belut');
  assert.equal(m.tersedia, false);
  assert.equal(m.bisa_dipesan, false);
  assert.equal(m.varian[0].bisa_dipesan, false);
  assert.equal(m.varian[0].tersedia, true); // ukurannya sendiri tidak diubah

  assert.equal((await sebagai('waiters').patch(`/menu/${menu['Cobek Belut'].id}/availability`, { tersedia: true })).status, 200);
  assert.equal(cari((await publik('/public/menu')).body.data, 'Cobek Belut').bisa_dipesan, true);

  assert.equal((await sebagai('dapur').patch('/menu/999999999/availability', { tersedia: false })).status, 404);
  assert.equal((await sebagai('dapur').patch(`/menu/${menu['Cobek Belut'].id}/availability`, { tersedia: 'false' })).status, 400);
  assert.equal((await sebagai('dapur').patch(`/menu/${menu['Cobek Belut'].id}/availability`, {})).status, 400);
});

test('habis satu ukuran: Bakakak Besar habis, Sedang masih bisa; semua ukuran habis -> menu tidak bisa dipesan', async () => {
  const { Sedang, Besar } = menu['Bakakak Ayam Kampung'].varian;
  const res = await sebagai('dapur').patch(`/menu-variants/${Besar}/availability`, { tersedia: false });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { id: Besar, menu: 'Bakakak Ayam Kampung', nama: 'Besar', tersedia: false });

  let m = cari((await publik('/public/menu')).body.data, 'Bakakak Ayam Kampung');
  assert.equal(m.bisa_dipesan, true);
  assert.deepEqual(
    m.varian.map((v) => [v.nama, v.bisa_dipesan]),
    [
      ['Sedang', true],
      ['Besar', false],
    ],
  );

  await sebagai('dapur').patch(`/menu-variants/${Sedang}/availability`, { tersedia: false });
  m = cari((await publik('/public/menu')).body.data, 'Bakakak Ayam Kampung');
  assert.equal(m.tersedia, true);
  assert.equal(m.bisa_dipesan, false);
  assert.equal((await sebagai('dapur').patch('/menu-variants/999999999/availability', { tersedia: false })).status, 404);
});

test('menu yang tidak dijual lagi: tandai habis ditolak 409', async () => {
  await db('menu_items').where({ id: menu.Gehu.id }).update({ aktif: false });
  const res = await sebagai('dapur').patch(`/menu/${menu.Gehu.id}/availability`, { tersedia: false });
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'Menu ini sudah tidak dijual');
  const varian = await sebagai('dapur').patch(`/menu-variants/${menu.Gehu.varian.Reguler}/availability`, { tersedia: false });
  assert.equal(varian.status, 409);
});

test('rekomendasi AI: data dikirim sesuai kontrak, saran di luar menu / habis / di keranjang / dobel dibuang, maks 5', async () => {
  await db('menu_items').where({ id: menu['Goreng Belut'].id }).update({ tersedia: false });
  const karedok = menu.Karedok;
  const nilaBakar = menu['Nila Bakar'];
  const esJeruk = menu['Es Jeruk'];
  const gorengBelut = menu['Goreng Belut'];
  jawabanAi = () => ({
    model_versi: 'uji-1',
    rekomendasi: [
      { menu_item_id: karedok.id, menu_variant_id: karedok.varian.Reguler, alasan: 'Segar untuk teman ikan', skor: 0.9 },
      { menu_item_id: 999999, menu_variant_id: 999999, alasan: 'Tidak ada', skor: 0.8 },
      { menu_item_id: gorengBelut.id, menu_variant_id: gorengBelut.varian.Reguler, alasan: 'Sedang habis', skor: 0.8 },
      { menu_item_id: nilaBakar.id, menu_variant_id: nilaBakar.varian.Sedang, alasan: 'Sudah di keranjang', skor: 0.8 },
      { menu_item_id: karedok.id, menu_variant_id: karedok.varian.Reguler, alasan: 'Dobel', skor: 0.7 },
      { menu_item_id: esJeruk.id, menu_variant_id: karedok.varian.Reguler, alasan: 'Varian milik menu lain', skor: 0.7 },
      { menu_item_id: esJeruk.id, menu_variant_id: esJeruk.varian.Reguler, alasan: 'Pas untuk siang hari', skor: 0.6 },
      { bukan: 'bentuk yang benar' },
    ],
  });

  const res = await minta({ jumlah_orang: 4, keranjang: [nilaBakar.varian.Sedang], preferensi: ['ikan'], budget_per_orang: 50000 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.sumber, 'ai');
  assert.equal(res.body.data.model_versi, 'uji-1');
  assert.deepEqual(
    res.body.data.rekomendasi.map((r) => [r.nama, r.varian, r.harga, r.alasan]),
    [
      ['Karedok', 'Reguler', 20000, 'Segar untuk teman ikan'],
      ['Es Jeruk', 'Reguler', 15000, 'Pas untuk siang hari'],
    ],
  );

  // Yang dikirim ke AI: hanya menu yang bisa dipesan, keranjang diterjemahkan ke menu + varian
  assert.equal(permintaanAi.jumlah_orang, 4);
  assert.deepEqual(permintaanAi.preferensi, ['ikan']);
  assert.equal(permintaanAi.budget_per_orang, 50000);
  assert.deepEqual(permintaanAi.keranjang, [{ menu_item_id: nilaBakar.id, menu_variant_id: nilaBakar.varian.Sedang, jumlah: 1 }]);
  assert.equal(permintaanAi.menu_tersedia.length, 52);
  assert.equal(
    permintaanAi.menu_tersedia.some((m) => m.nama === 'Goreng Belut'),
    false,
  );
  assert.ok(permintaanAi.waktu);

  // AI boleh mengirim lebih dari 5, yang dipakai paling banyak 5
  jawabanAi = (p) => ({ model_versi: 'uji-2', rekomendasi: p.menu_tersedia.map((m) => ({ menu_item_id: m.menu_item_id, menu_variant_id: m.varian[0].id, alasan: 'x', skor: 0.5 })) });
  assert.equal((await minta({})).body.data.rekomendasi.length, 5);
});

test('rekomendasi cadangan: AI error / lambat > 3 detik -> menu favorit PIC yang bisa dipesan, sesuai budget', async () => {
  modeAi = 'error';
  const res = await minta({});
  assert.equal(res.body.data.sumber, 'cadangan');
  assert.deepEqual(
    res.body.data.rekomendasi.map((r) => r.nama),
    ['Bakakak Ayam Kampung', 'Nila Bakar', 'Cobek Belut', 'Karedok', 'Nila Cobek'],
  );

  // Habis dan yang sudah di keranjang tidak disarankan; budget per orang x jumlah orang
  await db('menu_items').where({ id: menu['Cobek Belut'].id }).update({ tersedia: false });
  const hemat = await minta({ jumlah_orang: 1, budget_per_orang: 25000, keranjang: [menu.Karedok.varian.Reguler] });
  assert.deepEqual(
    hemat.body.data.rekomendasi.map((r) => r.nama),
    [],
  );
  const cukup = await minta({ jumlah_orang: 2, budget_per_orang: 25000 });
  assert.deepEqual(
    cukup.body.data.rekomendasi.map((r) => `${r.nama} ${r.harga}`),
    ['Nila Bakar 50000', 'Karedok 20000', 'Nila Cobek 50000'],
  );

  modeAi = 'lambat';
  const mulai = Date.now();
  const lambat = await minta({});
  assert.equal(lambat.body.data.sumber, 'cadangan');
  assert.ok(Date.now() - mulai < 3900, 'tidak menunggu AI lebih dari 3 detik');
});

test('rekomendasi: validasi masukan dan batas 20 kali per menit', async () => {
  modeAi = 'error';
  assert.equal((await minta({ keranjang: 'bukan-array' })).status, 400);
  assert.equal((await minta({ budget_per_orang: 500 })).status, 400);
  assert.equal((await minta({ jumlah_orang: 31 })).status, 400);
  resetBatasPermintaan();
  for (let i = 0; i < 20; i += 1) assert.equal((await minta({})).status, 200);
  assert.equal((await minta({})).status, 429);
});
