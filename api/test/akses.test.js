/**
 * Tes MATRIKS AKSES (langkah 8): setiap peran dicoba ke setiap endpoint staf.
 * Bukti indikator Project Plan: "backend menolak akses yang tidak sesuai peran, termasuk akses langsung
 * ke endpoint". Setiap endpoint baru cukup ditambah SATU baris di MATRIKS.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// Harus diatur SEBELUM modul aplikasi dimuat (env.js membacanya saat import)
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { izinkanPeran } = await import('../src/middlewares/izinkan-peran.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const PESAN_401 = 'Sesi login berakhir, silakan login kembali';
const PESAN_403 = 'Anda tidak memiliki akses ke fitur ini';
const KUNCI_UJI = 'dapur.batas_terlambat_menit';

/** Kolom: tanpa tiket, lalu 5 peran sesuai urutan PERAN */
const MATRIKS = [
  { endpoint: 'GET /api/v1/auth/me', harapan: [401, 200, 200, 200, 200, 200] },
  { endpoint: 'GET /api/v1/settings', harapan: [401, 403, 403, 403, 403, 200] },
  { endpoint: `PATCH /api/v1/settings/${KUNCI_UJI}`, body: { nilai: 45 }, harapan: [401, 403, 403, 403, 403, 200] },
];

const tiket = {};
let barisAsli;

const hapusAkunUji = () => db('users').where('username', 'like', 'akses\\_%').del();

before(async () => {
  await hapusAkunUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `Akses ${peran}`, username: `akses_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) {
    tiket[peran] = jwt.sign({ peran, mfa: true }, env.jwtSecret, { subject: String(id), expiresIn: '1h' });
  }

  // PATCH butuh baris pengaturan (di CI database tidak di-seed). Simpan nilai asli untuk dikembalikan
  barisAsli = await db('settings').where({ kunci: KUNCI_UJI }).first();
  if (!barisAsli) {
    await db('settings').insert({ kunci: KUNCI_UJI, nilai: JSON.stringify(45), deskripsi: 'uji' });
  }
});

after(async () => {
  if (barisAsli) {
    await db('settings')
      .where({ kunci: KUNCI_UJI })
      .update({ nilai: JSON.stringify(barisAsli.nilai), diubah_oleh: barisAsli.diubah_oleh });
  } else {
    await db('settings').where({ kunci: KUNCI_UJI }).del();
  }
  await hapusAkunUji();
  await db.destroy();
});

const kirim = (endpoint, body, token) => {
  const [metode, alamat] = endpoint.split(' ');
  const req = request(app)[metode.toLowerCase()](alamat);
  if (token) req.set('Authorization', `Bearer ${token}`);
  return body ? req.send(body) : req;
};

for (const { endpoint, body, harapan } of MATRIKS) {
  test(`matriks akses: ${endpoint}`, async (t) => {
    const pemanggil = [['tanpa tiket', undefined], ...PERAN.map((p) => [p, tiket[p]])];

    for (const [i, [nama, token]] of pemanggil.entries()) {
      await t.test(`${nama} -> ${harapan[i]}`, async () => {
        const res = await kirim(endpoint, body, token);
        assert.equal(res.status, harapan[i]);
        if (res.status === 401) assert.deepEqual(res.body, { status: 'fail', message: PESAN_401 });
        if (res.status === 403) assert.deepEqual(res.body, { status: 'fail', message: PESAN_403 });
      });
    }
  });
}

test('403 diperiksa SEBELUM validasi dan sebelum mencari data (tidak membocorkan apa pun)', async () => {
  const nilaiSalah = await kirim(`PATCH /api/v1/settings/${KUNCI_UJI}`, { nilai: 'bukan angka' }, tiket.waiters);
  const kunciTidakAda = await kirim('PATCH /api/v1/settings/kunci.tidak.ada', { nilai: 1 }, tiket.waiters);

  assert.equal(nilaiSalah.status, 403); // bukan 400
  assert.equal(kunciTidakAda.status, 403); // bukan 404
});

test('peran diambil dari database: manager yang diturunkan jadi kasir langsung ditolak 403', async () => {
  await db('users').where({ username: 'akses_manager' }).update({ peran: 'kasir' });
  try {
    const res = await kirim('GET /api/v1/settings', undefined, tiket.manager); // tiket lama masih bertuliskan manager
    assert.equal(res.status, 403);
  } finally {
    await db('users').where({ username: 'akses_manager' }).update({ peran: 'manager' });
  }
});

test('salah ketik nama peran saat menulis route langsung ketahuan', () => {
  assert.throws(() => izinkanPeran('waiter'), /Peran tidak dikenal/);
});
