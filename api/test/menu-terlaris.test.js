/**
 * Tes tanda best seller `terlaris` di menu (GET /public/menu, GET /menu; keputusan tim 30 Nov 2026):
 *   - data penjualan belum cukup (< MIN_PESANAN_TERLARIS pesanan dalam 30 hari) -> menu awal dari PIC (TERLARIS_AWAL)
 *   - data cukup -> JUMLAH_TERLARIS menu dengan porsi terjual terbanyak; menu yang dibatalkan tidak dihitung
 *
 * Data uji: meja TL*, menu "Uji TL", akun tl_*, dihapus di akhir. Menu awal PIC (mis. "Cimplung") dibuat hanya kalau
 * belum ada di database tes, dan dihapus lagi di akhir.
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
const NAMA_AWAL = TERLARIS_AWAL[2];
let menuAwalDibuat = false;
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

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(['penerima_tamu', 'waiters'].map((peran) => ({ nama: `TL ${peran}`, username: `tl_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  [{ id: idMeja }] = await db('tables')
    .insert({ nomor: 'TL1', area: 'indoor', kapasitas: 4, qr_token: `tlqr${crypto.randomBytes(24).toString('base64url')}` })
    .returning('id');

  for (const huruf of ['A', 'B', 'C', 'D', 'E']) {
    const [m] = await db('menu_items').insert({ nama: `Uji TL ${huruf}`, kategori: 'makanan', kelas_masak: 'normal' }).returning('id');
    const [v] = await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Reguler', harga: 10000 }).returning('id');
    varian[huruf] = v.id;
  }
  if (!(await db('menu_items').where({ nama: NAMA_AWAL }).first('id'))) {
    const [m] = await db('menu_items').insert({ nama: NAMA_AWAL, kategori: 'makanan', kelas_masak: 'cepat' }).returning('id');
    await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Reguler', harga: 15000 });
    menuAwalDibuat = true;
  }
});

after(async () => {
  await hapusDataUji();
  if (menuAwalDibuat) {
    const idMenu = db('menu_items').where({ nama: NAMA_AWAL }).select('id');
    await db('menu_variants').whereIn('menu_item_id', idMenu).del();
    await db('menu_items').where({ nama: NAMA_AWAL }).del();
  }
  await db.destroy();
});

/** nama menu -> terlaris, dari GET /public/menu */
const tandaTerlaris = async () => {
  const res = await request(app).get('/api/v1/public/menu');
  assert.equal(res.status, 200);
  return Object.fromEntries(res.body.data.kategori.flatMap((k) => k.items).map((m) => [m.nama, m.terlaris]));
};

const jumlahPesananBaru = async () =>
  (
    await db('orders')
      .whereNot('status', 'dibatalkan')
      .whereRaw("waktu_masuk_dapur >= now() - interval '30 days'")
      .first(db.raw('count(*)::int AS n'))
  ).n;

test('data penjualan belum cukup: tanda terlaris dari menu awal PIC', async (t) => {
  if ((await jumlahPesananBaru()) >= MIN_PESANAN_TERLARIS) return t.skip('database tes sudah berisi banyak pesanan');
  const tanda = await tandaTerlaris();
  assert.equal(tanda[NAMA_AWAL], true, `${NAMA_AWAL} termasuk menu awal PIC`);
  assert.equal(tanda['Uji TL A'], false);
});

test('data penjualan cukup: menu dengan porsi terbanyak, menu batal tidak dihitung', async () => {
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

  // Urutan porsi per pesanan: A 5 > B 4 > C 3 > D 2 > E 1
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

  const tanda = await tandaTerlaris();
  const ujiTerlaris = ['A', 'B', 'C', 'D', 'E'].filter((h) => tanda[`Uji TL ${h}`]);
  assert.equal(JUMLAH_TERLARIS, 4);
  assert.deepEqual(ujiTerlaris, ['A', 'B', 'C', 'D'], 'empat menu terlaris; E yang dibatalkan tidak dihitung');
  assert.equal(tanda[NAMA_AWAL], false, 'menu awal PIC tidak dipakai lagi setelah data cukup');

  const staf = await request(app).get('/api/v1/menu').set('Authorization', `Bearer ${tiket.waiters}`);
  const a = staf.body.data.kategori.flatMap((k) => k.items).find((m) => m.nama === 'Uji TL A');
  assert.equal(a.terlaris, true, 'GET /menu staf juga membawa tanda terlaris');
});
