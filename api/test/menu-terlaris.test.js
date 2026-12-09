/**
 * Tes tanda best seller `terlaris` di menu, dihitung PER KATEGORI (GET /public/menu, GET /menu; keputusan tim 30 Nov):
 *   - kategori yang penjualannya belum cukup (< MIN_PESANAN_TERLARIS pesanan dalam 30 hari) -> menu awal (TERLARIS_AWAL)
 *   - kategori yang cukup -> JUMLAH_TERLARIS[kategori] menu dengan porsi terjual terbanyak; menu batal tidak dihitung
 *   - kategori lain tetap memakai menu awalnya walau satu kategori sudah cukup
 *   - urutan di tiap kategori: andalan, lalu terlaris, lalu sisanya (urut nama)
 *
 * Data uji: meja TL*, menu "Uji TL", akun tl_*, dihapus di akhir. Menu awal yang dipakai tes (Cimplung, Kelapa Murni)
 * dibuat hanya kalau belum ada di database tes, dan dihapus lagi di akhir.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { TERLARIS_AWAL, JUMLAH_TERLARIS, MIN_PESANAN_TERLARIS } = await import('../src/services/menu.service.js');

const app = createApp();
const tiket = {};
const varian = {}; // huruf -> id varian "Uji TL <huruf>"
const AWAL_MAKANAN = TERLARIS_AWAL.makanan[2];
const AWAL_MINUMAN = TERLARIS_AWAL.minuman[0];
const menuAwalDibuat = [];
let idMeja;

const hapusDataUji = async () => {
  const idKunjungan = db('dining_sessions').whereIn('table_id', db('tables').where('nomor', 'like', 'TL%').select('id')).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('id', idKunjungan).del();
  await db('tables').where('nomor', 'like', 'TL%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji TL%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji TL%').del();
  await db('users').where('username', 'like', 'tl\\_%').del();
};

const buatMenu = async (nama, kategori) => {
  const [m] = await db('menu_items').insert({ nama, kategori, kelas_masak: 'normal' }).returning('id');
  const [v] = await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Reguler', harga: 10000 }).returning('id');
  return v.id;
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(['penerima_tamu', 'waiters'].map((peran) => ({ nama: `TL ${peran}`, username: `tl_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  [{ id: idMeja }] = await db('tables')
    .insert({ nomor: 'TL1', area: 'indoor', kapasitas: 4, qr_token: `tlqr${crypto.randomBytes(24).toString('base64url')}` })
    .returning('id');

  for (const huruf of ['A', 'B', 'C', 'D', 'E']) varian[huruf] = await buatMenu(`Uji TL ${huruf}`, 'makanan');
  varian.Minum = await buatMenu('Uji TL Minum', 'minuman');
  for (const [nama, kategori] of [
    [AWAL_MAKANAN, 'makanan'],
    [AWAL_MINUMAN, 'minuman'],
  ]) {
    if (!(await db('menu_items').where({ nama }).first('id'))) {
      await buatMenu(nama, kategori);
      menuAwalDibuat.push(nama);
    }
  }
});

after(async () => {
  await hapusDataUji();
  for (const nama of menuAwalDibuat) {
    const idMenu = db('menu_items').where({ nama }).select('id');
    await db('menu_variants').whereIn('menu_item_id', idMenu).del();
    await db('menu_items').where({ nama }).del();
  }
  await db.destroy();
});

/** nama menu -> terlaris, dari GET /public/menu */
const tandaTerlaris = async () => {
  const res = await request(app).get('/api/v1/public/menu');
  assert.equal(res.status, 200);
  return Object.fromEntries(res.body.data.kategori.flatMap((k) => k.items).map((m) => [m.nama, m.terlaris]));
};

/** Jumlah pesanan 30 hari terakhir yang memuat menu sebuah kategori (sama dengan aturan di menu.service.js) */
const pesananKategori = async (kategori) =>
  (
    await db('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .join('menu_variants as v', 'v.id', 'oi.menu_variant_id')
      .join('menu_items as m', 'm.id', 'v.menu_item_id')
      .where('m.kategori', kategori)
      .whereNot('o.status', 'dibatalkan')
      .where('oi.dibatalkan', false)
      .whereRaw("o.waktu_masuk_dapur >= now() - interval '30 days'")
      .first(db.raw('count(DISTINCT o.id)::int AS n'))
  ).n;

test('jumlah jempol per kategori dan menu awal sesuai keputusan tim', () => {
  assert.deepEqual(JUMLAH_TERLARIS, { makanan: 4, sambel: 1, cemilan: 1, aneka_gorengan: 1, minuman: 3 });
  for (const [kategori, jumlah] of Object.entries(JUMLAH_TERLARIS)) {
    assert.equal(TERLARIS_AWAL[kategori].length, jumlah, `menu awal ${kategori}`);
  }
});

test('penjualan belum cukup: tanda terlaris dari menu awal kategori itu', async (t) => {
  if ((await pesananKategori('makanan')) >= MIN_PESANAN_TERLARIS) return t.skip('database tes sudah berisi banyak pesanan');
  const tanda = await tandaTerlaris();
  assert.equal(tanda[AWAL_MAKANAN], true, `${AWAL_MAKANAN} termasuk menu awal makanan`);
  assert.equal(tanda[AWAL_MINUMAN], true, `${AWAL_MINUMAN} termasuk menu awal minuman`);
  assert.equal(tanda['Uji TL A'], false);
});

test('makanan cukup: porsi terbanyak per kategori, menu batal tidak dihitung, minuman tetap memakai menu awal', async () => {
  const sesi = await request(app)
    .post('/api/v1/sessions')
    .set('Authorization', `Bearer ${tiket.penerima_tamu}`)
    .send({ table_ids: [idMeja], jumlah_orang: 4 });
  assert.equal(sesi.status, 201, JSON.stringify(sesi.body));

  const pesan = (items) =>
    request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tiket.waiters}`)
      .send({ dining_session_id: sesi.body.data.id, items });

  // Urutan porsi per pesanan: A 5 > B 4 > C 3 > D 2 > E 1 (semua makanan)
  for (let i = 0; i < MIN_PESANAN_TERLARIS; i += 1) {
    const res = await pesan(['A', 'B', 'C', 'D', 'E'].map((h, j) => ({ menu_variant_id: varian[h], jumlah: 5 - j })));
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  // E dipesan sangat banyak tetapi dibatalkan: tidak boleh naik ke peringkat atas
  const batal = await pesan([{ menu_variant_id: varian.E, jumlah: 50 }]);
  assert.equal(batal.status, 201, JSON.stringify(batal.body));
  const itemBatal = await db('order_items').where({ order_id: batal.body.data.id }).first('id');
  const dibatalkan = await request(app)
    .patch(`/api/v1/orders/${batal.body.data.id}/items/${itemBatal.id}/cancel`)
    .set('Authorization', `Bearer ${tiket.waiters}`)
    .send({ alasan_batal: 'Uji batal' });
  assert.equal(dibatalkan.status, 200, JSON.stringify(dibatalkan.body));
  // Minuman hanya dipesan sekali: belum cukup, jadi tetap memakai menu awal minuman
  assert.equal((await pesan([{ menu_variant_id: varian.Minum, jumlah: 10 }])).status, 201);

  const tanda = await tandaTerlaris();
  const makananTerlaris = ['A', 'B', 'C', 'D', 'E'].filter((h) => tanda[`Uji TL ${h}`]);
  assert.deepEqual(makananTerlaris, ['A', 'B', 'C', 'D'], 'empat makanan terlaris; E yang dibatalkan tidak dihitung');
  assert.equal(tanda[AWAL_MAKANAN], false, 'menu awal makanan tidak dipakai lagi setelah penjualannya cukup');
  assert.equal(tanda[AWAL_MINUMAN], true, 'minuman belum cukup data: tetap menu awal');
  assert.equal(tanda['Uji TL Minum'], false);

  const staf = await request(app).get('/api/v1/menu').set('Authorization', `Bearer ${tiket.waiters}`);
  const a = staf.body.data.kategori.flatMap((k) => k.items).find((m) => m.nama === 'Uji TL A');
  assert.equal(a.terlaris, true, 'GET /menu staf juga membawa tanda terlaris');
});

test('urutan menu: andalan di atas, lalu terlaris, lalu sisanya', async () => {
  const res = await request(app).get('/api/v1/public/menu');
  assert.equal(res.status, 200);
  const kelompok = (m) => (m.andalan ? 0 : m.terlaris ? 1 : 2);
  for (const { kategori, items } of res.body.data.kategori) {
    for (let i = 1; i < items.length; i += 1) {
      const [x, y] = [items[i - 1], items[i]];
      assert.ok(kelompok(x) <= kelompok(y), `${kategori}: ${x.nama} seharusnya tidak di atas ${y.nama}`);
    }
  }
  const makanan = res.body.data.kategori.find((k) => k.kategori === 'makanan').items.map((m) => m.nama);
  assert.ok(makanan.indexOf('Uji TL D') < makanan.indexOf('Uji TL E'), 'D (terlaris) di atas E (bukan terlaris)');
});
