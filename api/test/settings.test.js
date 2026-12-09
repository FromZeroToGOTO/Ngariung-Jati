/**
 * Tes pengaturan restoran: GET /settings dan PATCH /settings/:kunci (khusus manager).
 * Pengaturan asli di database disimpan dulu lalu dikembalikan di akhir, jadi data laptopmu tidak berubah.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// Harus diatur SEBELUM modul aplikasi dimuat (env.js membacanya saat import)
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { PENGATURAN } = await import('../src/db/seeds/02_settings.js');

const app = createApp();
let tiketManager;
let simpananAsli = [];

const hapusAkunUji = () => db('users').where('username', 'like', 'set\\_%').del();

const isiPengaturanAwal = async () => {
  await db('settings').del();
  await db('settings').insert(PENGATURAN.map((p) => ({ ...p, nilai: JSON.stringify(p.nilai) })));
};

before(async () => {
  await hapusAkunUji();
  simpananAsli = await db('settings').select('*');
  const [manager] = await db('users')
    .insert({ nama: 'Uji Manager', username: 'set_manager', password_hash: 'x', peran: 'manager' })
    .returning('id');
  tiketManager = jwt.sign({ peran: 'manager', mfa: true }, env.jwtSecret, { subject: String(manager.id), expiresIn: '1h' });
});

beforeEach(isiPengaturanAwal);

after(async () => {
  await db('settings').del();
  if (simpananAsli.length > 0) {
    await db('settings').insert(simpananAsli.map((b) => ({ ...b, nilai: JSON.stringify(b.nilai) })));
  }
  await hapusAkunUji();
  await db.destroy();
});

const ubah = (kunci, body) =>
  request(app).patch(`/api/v1/settings/${kunci}`).set('Authorization', `Bearer ${tiketManager}`).send(body);

const pesanNilai = (res) => res.body.errors?.[0]?.message;

// ===== GET /settings =====

test('GET /settings: 12 pengaturan urut kunci, tipe nilai benar', async () => {
  const res = await request(app).get('/api/v1/settings').set('Authorization', `Bearer ${tiketManager}`);

  assert.equal(res.status, 200);
  const { items } = res.body.data;
  assert.equal(items.length, 12);
  assert.deepEqual(items.map((i) => i.kunci), [...items.map((i) => i.kunci)].sort());
  assert.deepEqual(Object.keys(items[0]).sort(), ['deskripsi', 'diubah_oleh', 'kunci', 'nilai', 'updated_at']);

  const nilai = Object.fromEntries(items.map((i) => [i.kunci, i.nilai]));
  assert.equal(nilai['restoran.jam_buka'], '09:00');
  assert.equal(nilai['restoran.wa_outlet'], '628138935935'); // tetap teks, bukan angka
  assert.equal(nilai['booking.maks_per_hari'], 10);
  assert.equal(nilai['tagihan.pajak_persen'], 10);
  assert.equal(items[0].diubah_oleh, null);
});

// ===== PATCH angka =====

test('ubah angka: 200, nilai baru tersimpan sebagai angka, diubah_oleh = nama manager', async () => {
  const res = await ubah('booking.maks_per_hari', { nilai: 15 });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.kunci, 'booking.maks_per_hari');
  assert.equal(res.body.data.nilai, 15);
  assert.equal(res.body.data.diubah_oleh, 'Uji Manager');

  const { tipe } = await db('settings').where({ kunci: 'booking.maks_per_hari' }).first(db.raw('jsonb_typeof(nilai) AS tipe'));
  assert.equal(tipe, 'number');
});

test('0 booking per hari boleh (booking ditutup sementara)', async () => {
  assert.equal((await ubah('booking.maks_per_hari', { nilai: 0 })).status, 200);
});

test('angka di luar batas ditolak dengan pesan jelas (contoh dari kontrak)', async () => {
  const res = await ubah('dapur.batas_terlambat_menit', { nilai: 5 });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Input tidak valid');
  assert.deepEqual(res.body.errors, [{ field: 'nilai', message: 'Batas terlambat dapur harus antara 10 dan 120 menit' }]);
});

test('nilai bukan bilangan bulat ditolak', async (t) => {
  for (const nilai of [12.5, '15', null, true]) {
    await t.test(JSON.stringify(nilai), async () => {
      const res = await ubah('antrean.toleransi_panggil_menit', { nilai });
      assert.equal(res.status, 400);
      assert.equal(pesanNilai(res), 'Toleransi panggil antrean harus berupa bilangan bulat');
    });
  }
});

// ===== PATCH jam =====

test('jam dengan format salah ditolak', async (t) => {
  for (const nilai of ['9:00', '24:00', '09.00', '09:60', 900]) {
    await t.test(JSON.stringify(nilai), async () => {
      const res = await ubah('restoran.jam_buka', { nilai });
      assert.equal(res.status, 400);
      assert.equal(pesanNilai(res), 'Jam buka restoran harus berformat HH:MM, contoh 09:00');
    });
  }
});

test('jam valid diterima', async () => {
  const res = await ubah('restoran.jam_tutup', { nilai: '20:30' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.nilai, '20:30');
});

test('urutan jam dijaga', async (t) => {
  const kasus = [
    ['jam tutup sebelum jam buka', 'restoran.jam_tutup', '08:00', 'Jam tutup restoran harus setelah jam buka'],
    ['jam buka dimundurkan melewati jam booking pertama', 'restoran.jam_buka', '10:00', 'Jam booking (09:00–17:00) harus berada di dalam jam buka restoran (10:00–18:00)'],
    ['jam booking terakhir = jam tutup', 'booking.jam_akhir', '18:00', 'Jam booking (09:00–18:00) harus berada di dalam jam buka restoran (09:00–18:00)'],
    ['jam booking pertama setelah jam booking terakhir', 'booking.jam_mulai', '17:30', 'Jam booking paling awal tidak boleh setelah jam booking paling akhir'],
  ];
  for (const [nama, kunci, nilai, pesan] of kasus) {
    await t.test(nama, async () => {
      const res = await ubah(kunci, { nilai });
      assert.equal(res.status, 400);
      assert.equal(pesanNilai(res), pesan);
    });
  }
});

test('dua manager mengubah jam BERSAMAAN: yang kedua diperiksa dengan nilai terbaru, bukan nilai lama', async () => {
  // Masing-masing sah sendiri-sendiri, tetapi kalau dua-duanya berlaku jam booking melewati jam tutup
  const [a, b] = await Promise.all([
    ubah('restoran.jam_tutup', { nilai: '17:30' }),
    ubah('booking.jam_akhir', { nilai: '17:45' }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 400]);

  const jam = Object.fromEntries(
    (await db('settings').whereIn('kunci', ['restoran.jam_tutup', 'booking.jam_akhir'])).map((r) => [r.kunci, r.nilai]),
  );
  assert.ok(jam['booking.jam_akhir'] < jam['restoran.jam_tutup']);
});

// ===== PATCH nomor WA =====

test('nomor WA 08... dirapikan menjadi 62... dan tetap disimpan sebagai teks', async () => {
  const res = await ubah('restoran.wa_outlet', { nilai: '0813-8935-935' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.nilai, '628138935935');

  const { tipe } = await db('settings').where({ kunci: 'restoran.wa_outlet' }).first(db.raw('jsonb_typeof(nilai) AS tipe'));
  assert.equal(tipe, 'string');
});

test('nomor WA tidak valid ditolak', async () => {
  const res = await ubah('restoran.wa_outlet', { nilai: '12345' });
  assert.equal(res.status, 400);
  assert.equal(pesanNilai(res), 'Nomor WhatsApp outlet harus diawali 62 dan berisi 10–15 angka');
});

// ===== Kesalahan umum =====

test('kunci yang tidak ada: 404', async () => {
  const res = await ubah('restoran.pajak', { nilai: 10 });
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { status: 'fail', message: 'Pengaturan tidak ditemukan' });
});

test('nama properti bawaan JavaScript bukan pengaturan: 404', async (t) => {
  for (const kunci of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    await t.test(kunci, async () => {
      const res = await ubah(kunci, { nilai: '081234567890' });
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, { status: 'fail', message: 'Pengaturan tidak ditemukan' });
    });
  }
});

test('nilai tidak dikirim: 400 "nilai wajib diisi"', async () => {
  const res = await ubah('booking.maks_per_hari', {});
  assert.equal(res.status, 400);
  assert.deepEqual(res.body.errors, [{ field: 'nilai', message: 'nilai wajib diisi' }]);
});
