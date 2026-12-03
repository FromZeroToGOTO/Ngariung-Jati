/**
 * Tes GET /public/info (kontrak API kelompok K): bentuk jawaban sesuai kontrak, nilai dari tabel settings dan
 * langsung berlaku setelah diubah, buka_sekarang mengikuti jam WIB, tanpa login, boleh disimpan sebentar.
 * Pengaturan yang diubah disimpan lalu dikembalikan (yang belum ada dibuat lalu dihapus).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { jamSekarangWib } = await import('../src/services/antrean.service.js');

const app = createApp();
const KUNCI = [
  'restoran.jam_buka',
  'restoran.jam_tutup',
  'restoran.wa_outlet',
  'booking.min_jam_sebelum',
  'booking.toleransi_telat_menit',
];
let simpanan = [];

const atur = async (nilai) => {
  for (const [kunci, isi] of Object.entries(nilai)) {
    const ada = await db('settings').where({ kunci }).first('kunci');
    if (ada) await db('settings').where({ kunci }).update({ nilai: JSON.stringify(isi) });
    else await db('settings').insert({ kunci, nilai: JSON.stringify(isi), deskripsi: 'uji info publik' });
  }
};

before(async () => {
  simpanan = await db('settings').whereIn('kunci', KUNCI).select('kunci', 'nilai');
});

after(async () => {
  await db('settings')
    .whereIn('kunci', KUNCI)
    .whereNotIn(
      'kunci',
      simpanan.map((s) => s.kunci),
    )
    .del();
  for (const { kunci, nilai } of simpanan) await db('settings').where({ kunci }).update({ nilai: JSON.stringify(nilai) });
  await db.destroy();
});

const ambil = async () => {
  const res = await request(app).get('/api/v1/public/info');
  assert.equal(res.status, 200, 'publik, tanpa login');
  return res;
};

test('info publik: bentuk sesuai kontrak, nilai dari pengaturan, boleh disimpan sebentar', async () => {
  await atur({
    'restoran.jam_buka': '00:00',
    'restoran.jam_tutup': '23:59',
    'restoran.wa_outlet': '628111222333',
    'booking.min_jam_sebelum': 8,
    'booking.toleransi_telat_menit': 20,
    'tagihan.pajak_persen': 11,
  });
  const res = await ambil();
  assert.match(res.headers['cache-control'], /public, max-age=60/);
  const d = res.body.data;
  assert.deepEqual(Object.keys(d).sort(), ['alamat', 'booking', 'buka_sekarang', 'fasilitas', 'jam_buka', 'jam_tutup', 'nama', 'pajak_persen', 'wa']);
  assert.equal(d.pajak_persen, 11);
  assert.deepEqual(
    [d.nama, d.alamat, d.jam_buka, d.jam_tutup, d.wa],
    ['Warung Pengkolan Jati Cabang 2', 'Sawah Pojok, Naluk, Cimalaka, Sumedang', '00:00', '23:59', '628111222333'],
  );
  assert.deepEqual(d.fasilitas, ['Parkir', 'Mushola', 'Toilet', 'Baby chair']);
  assert.deepEqual(d.booking, { hari: 'Senin–Jumat', min_jam_sebelum: 8, toleransi_telat_menit: 20 });
  assert.equal(d.buka_sekarang, jamSekarangWib() < '23:59');
});

test('info publik: buka_sekarang = jam buka <= sekarang < jam tutup (WIB), langsung ikut pengaturan baru', async () => {
  const sekarang = jamSekarangWib();

  await atur({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '00:00' });
  assert.equal((await ambil()).body.data.buka_sekarang, false, 'jendela kosong: selalu tutup');

  await atur({ 'restoran.jam_buka': sekarang, 'restoran.jam_tutup': '23:59' });
  assert.equal((await ambil()).body.data.buka_sekarang, sekarang < '23:59', 'tepat jam buka: sudah buka');

  await atur({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': sekarang });
  assert.equal((await ambil()).body.data.buka_sekarang, false, 'tepat jam tutup: sudah tutup');
});
