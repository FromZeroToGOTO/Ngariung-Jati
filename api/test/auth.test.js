import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// Harus diatur SEBELUM modul aplikasi dimuat (env.js membacanya saat import)
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { resetBatasLogin } = await import('../src/middlewares/batas-login.js');

const app = createApp();
const PASSWORD = 'rahasia-uji-123';
const PESAN_LOGIN_GAGAL = 'Username atau password salah';
const PESAN_SESI_BERAKHIR = 'Sesi login berakhir, silakan login kembali';

// Akun uji dibuat sendiri (tidak bergantung pada seed), lalu dihapus lagi
const hapusAkunUji = () => db('users').where('username', 'like', 'uji\\_%').del();

before(async () => {
  await hapusAkunUji();
  const password_hash = await bcrypt.hash(PASSWORD, 4); // cost kecil agar tes cepat
  await db('users').insert([
    { nama: 'Uji Waiters', username: 'uji_waiters', password_hash, peran: 'waiters' },
    { nama: 'Uji Nonaktif', username: 'uji_nonaktif', password_hash, peran: 'kasir', aktif: false },
  ]);
});

after(async () => {
  await hapusAkunUji();
  await db.destroy();
});

beforeEach(() => resetBatasLogin());

const loginSebagai = (username, password = PASSWORD) =>
  request(app).post('/api/v1/auth/login').send({ username, password });

const tokenUntuk = (username) => db('users').where({ username }).first().then((u) =>
  jwt.sign({ peran: u.peran, mfa: true }, env.jwtSecret, { subject: String(u.id), expiresIn: '1h' }));

// ===== POST /auth/login =====

test('login benar: 200, tiket JWT, data user tanpa password_hash', async () => {
  const res = await loginSebagai('uji_waiters');

  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'success');
  assert.equal(res.body.data.expires_in, 43200); // 12 jam
  assert.deepEqual(Object.keys(res.body.data.user).sort(), ['id', 'nama', 'peran', 'username']);
  assert.equal(typeof res.body.data.user.id, 'number');
  assert.equal(res.body.data.user.peran, 'waiters');

  // Isi tiket: id (sub) dan peran saja
  const isi = jwt.verify(res.body.data.token, env.jwtSecret);
  assert.equal(isi.sub, String(res.body.data.user.id));
  assert.equal(isi.peran, 'waiters');
  assert.equal(isi.password_hash, undefined);
});

test('username huruf besar dan berspasi tetap bisa login', async () => {
  const res = await loginSebagai('  UJI_Waiters ');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.user.username, 'uji_waiters');
});

test('password salah dan username tidak ada: 401 dengan pesan yang SAMA', async () => {
  const salahPassword = await loginSebagai('uji_waiters', 'password-salah');
  const tidakAda = await loginSebagai('uji_tidak_ada');

  assert.equal(salahPassword.status, 401);
  assert.equal(tidakAda.status, 401);
  assert.deepEqual(salahPassword.body, { status: 'fail', message: PESAN_LOGIN_GAGAL });
  assert.deepEqual(tidakAda.body, salahPassword.body);
});

test('akun nonaktif dengan password benar: 403', async () => {
  const res = await loginSebagai('uji_nonaktif');
  assert.equal(res.status, 403);
  assert.equal(res.body.message, 'Akun Anda dinonaktifkan, hubungi manager');
});

test('akun nonaktif dengan password SALAH tetap 401 (tidak membocorkan status akun)', async () => {
  const res = await loginSebagai('uji_nonaktif', 'password-salah');
  assert.equal(res.status, 401);
  assert.equal(res.body.message, PESAN_LOGIN_GAGAL);
});

test('field kosong: 400 dengan pesan per field berbahasa Indonesia', async () => {
  const res = await request(app).post('/api/v1/auth/login').send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Input tidak valid');
  assert.deepEqual(res.body.errors, [
    { field: 'username', message: 'username wajib diisi' },
    { field: 'password', message: 'password wajib diisi' },
  ]);
});

test('salah 5 kali: percobaan ke-6 ditolak 429, walau password benar', async () => {
  for (let i = 0; i < 5; i += 1) {
    const res = await loginSebagai('uji_waiters', 'password-salah');
    assert.equal(res.status, 401);
  }
  const keEnam = await loginSebagai('uji_waiters');
  assert.equal(keEnam.status, 429);
  assert.equal(keEnam.body.message, 'Terlalu banyak percobaan login, coba lagi 15 menit lagi');
  assert.ok(Number(keEnam.headers['retry-after']) > 0);
});

test('batas 5 kali dihitung per username: akun lain tetap bisa login', async () => {
  for (let i = 0; i < 5; i += 1) await loginSebagai('uji_tidak_ada', 'password-salah');
  const akunLain = await loginSebagai('uji_waiters');
  assert.equal(akunLain.status, 200);
});

test('login berhasil menghapus hitungan salah sebelumnya', async () => {
  for (let i = 0; i < 4; i += 1) await loginSebagai('uji_waiters', 'password-salah');
  assert.equal((await loginSebagai('uji_waiters')).status, 200);
  for (let i = 0; i < 4; i += 1) await loginSebagai('uji_waiters', 'password-salah');
  assert.equal((await loginSebagai('uji_waiters')).status, 200);
});

test('40 tebakan salah dikirim BERSAMAAN: paling banyak 5 yang diproses, sisanya 429', async () => {
  const hasil = await Promise.all(
    Array.from({ length: 40 }, () => loginSebagai('uji_waiters', 'password-salah')),
  );
  const jumlah = (kode) => hasil.filter((r) => r.status === kode).length;

  assert.equal(jumlah(401), 5);
  assert.equal(jumlah(429), 35);
  assert.equal((await loginSebagai('uji_waiters')).status, 429); // password benar pun ditolak
});

test('kunci berlaku 15 menit PENUH sejak kegagalan ke-5', async () => {
  const awal = Date.parse('2026-11-22T05:00:00Z');
  mock.timers.enable({ apis: ['Date'], now: awal });
  try {
    await loginSebagai('uji_waiters', 'password-salah'); // gagal ke-1 pada 05:00
    mock.timers.tick(14 * 60 * 1000); // 05:14
    for (let i = 0; i < 4; i += 1) await loginSebagai('uji_waiters', 'password-salah'); // gagal ke-2..5

    mock.timers.tick(2 * 60 * 1000); // 05:16: gagal ke-1 sudah lewat 15 menit, tetapi kunci tetap
    const masihTerkunci = await loginSebagai('uji_waiters');
    assert.equal(masihTerkunci.status, 429);
    assert.ok(Number(masihTerkunci.headers['retry-after']) > 12 * 60); // sisa sekitar 13 menit

    mock.timers.tick(14 * 60 * 1000); // 05:30: sudah lebih dari 15 menit sejak gagal ke-5 (05:14)
    assert.equal((await loginSebagai('uji_waiters')).status, 200);
  } finally {
    mock.timers.reset();
  }
});

test('akun nonaktif dicoba 6 kali dengan password benar: tetap 403, tidak dihitung sebagai gagal', async () => {
  for (let i = 0; i < 6; i += 1) {
    const res = await loginSebagai('uji_nonaktif');
    assert.equal(res.status, 403);
  }
});

test('batas validasi login sesuai kontrak (username 3–50, password 6–100)', async (t) => {
  const kasus = [
    ['username 2 karakter', { username: 'ab', password: PASSWORD }, 'username', 'username minimal 3 karakter'],
    ['username 51 karakter', { username: 'a'.repeat(51), password: PASSWORD }, 'username', 'username maksimal 50 karakter'],
    ['username hanya spasi', { username: '     ', password: PASSWORD }, 'username', 'username tidak boleh kosong'],
    ['password 5 karakter', { username: 'uji_waiters', password: '12345' }, 'password', 'password minimal 6 karakter'],
    ['password 101 karakter', { username: 'uji_waiters', password: 'p'.repeat(101) }, 'password', 'password maksimal 100 karakter'],
  ];
  for (const [nama, body, field, pesan] of kasus) {
    await t.test(nama, async () => {
      const res = await request(app).post('/api/v1/auth/login').send(body);
      assert.equal(res.status, 400);
      assert.deepEqual(res.body.errors, [{ field, message: pesan }]);
    });
  }
});

// ===== GET /auth/me =====

test('/auth/me dengan tiket dari login: 200 dan data user', async () => {
  const { body } = await loginSebagai('uji_waiters');
  const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.data.token}`);

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'success', data: { user: body.data.user } });
});

test('/auth/me ditolak 401 untuk tiket yang tidak sah', async (t) => {
  const tiketAsli = await tokenUntuk('uji_waiters');
  const user = await db('users').where({ username: 'uji_waiters' }).first();
  const kasus = {
    'tanpa header Authorization': undefined,
    'header tanpa kata Bearer': tiketAsli,
    'tiket acak': 'Bearer bukan.tiket.asli',
    'tiket ditandatangani kunci lain': `Bearer ${jwt.sign({ peran: 'manager', mfa: true }, 'kunci-lain', { subject: String(user.id) })}`,
    'tiket kedaluwarsa': `Bearer ${jwt.sign({ peran: 'waiters', mfa: true }, env.jwtSecret, { subject: String(user.id), expiresIn: -10 })}`,
    'tiket algoritma none': `Bearer ${jwt.sign({ peran: 'manager', mfa: true }, null, { algorithm: 'none', subject: String(user.id) })}`,
    'tiket untuk user yang tidak ada': `Bearer ${jwt.sign({ peran: 'manager', mfa: true }, env.jwtSecret, { subject: '999999999', expiresIn: '1h' })}`,
    'tiket dengan sub bukan angka': `Bearer ${jwt.sign({ peran: 'manager', mfa: true }, env.jwtSecret, { subject: 'admin', expiresIn: '1h' })}`,
    // Ditandatangani kunci yang benar, tapi tanpa exp = berlaku selamanya (W4, 28 Nov)
    'tiket tanpa waktu kedaluwarsa': `Bearer ${jwt.sign({ peran: 'waiters', mfa: true }, env.jwtSecret, { subject: String(user.id) })}`,
    'tiket algoritma HS512': `Bearer ${jwt.sign({ peran: 'waiters', mfa: true }, env.jwtSecret, { subject: String(user.id), expiresIn: '1h', algorithm: 'HS512' })}`,
  };

  for (const [nama, header] of Object.entries(kasus)) {
    await t.test(nama, async () => {
      const req = request(app).get('/api/v1/auth/me');
      if (header) req.set('Authorization', header);
      const res = await req;
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, { status: 'fail', message: PESAN_SESI_BERAKHIR });
    });
  }
});

test('tiket yang isinya diubah (waiters -> manager) ditolak 401', async () => {
  const { body } = await loginSebagai('uji_waiters');
  const [kepala, , tandaTangan] = body.data.token.split('.');
  const isiPalsu = Buffer.from(JSON.stringify({ ...jwt.decode(body.data.token), peran: 'manager' })).toString('base64url');

  const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${kepala}.${isiPalsu}.${tandaTangan}`);
  assert.equal(res.status, 401);
});

test('akun dinonaktifkan manager: tiket lamanya langsung ditolak 401', async () => {
  const { body } = await loginSebagai('uji_waiters');
  await db('users').where({ username: 'uji_waiters' }).update({ aktif: false });
  try {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.data.token}`);
    assert.equal(res.status, 401);
  } finally {
    await db('users').where({ username: 'uji_waiters' }).update({ aktif: true });
  }
});

test('peran diubah manager: /auth/me langsung menampilkan peran terbaru dari database', async () => {
  const { body } = await loginSebagai('uji_waiters');
  const me = () => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.data.token}`);
  await db('users').where({ username: 'uji_waiters' }).update({ peran: 'dapur' });
  try {
    const res = await me();
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user.peran, 'dapur');
    // Dinaikkan ke peran ber-MFA (9 Des): tiket lama tanpa MFA ditolak, wajib login ulang + kode
    await db('users').where({ username: 'uji_waiters' }).update({ peran: 'kasir' });
    assert.equal((await me()).status, 401);
  } finally {
    await db('users').where({ username: 'uji_waiters' }).update({ peran: 'waiters' });
  }
});
