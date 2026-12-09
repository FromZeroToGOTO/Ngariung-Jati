/**
 * Tes MFA lewat email dan lupa password manager/kasir (keputusan Juanda 9 Des 2026, kontrak API kelompok A):
 *   POST /auth/login, /auth/mfa/send, /auth/mfa/verify, /auth/password/forgot, /auth/password/reset,
 *   /auth/mfa/reset/:id, /auth/logout-device
 *
 * Yang diuji:
 *   - peran tanpa MFA (waiters) tetap langsung mendapat tiket
 *   - login pertama manager/kasir: isi email -> kode ke email itu -> email tersimpan setelah kode benar
 *   - login berikutnya: kode langsung dikirim ke email tersimpan; kode sekali pakai, 5 menit, maks 5 kali salah,
 *     kirim ulang membatalkan kode lama
 *   - manager: tiket 1 jam; kasir: tiket 12 jam + perangkat diingat 12 jam
 *   - tiket manager/kasir tanpa tanda MFA ditolak
 *   - lupa password: jawaban sama untuk semua username, tautan sekali pakai, sesi lama berakhir
 *
 * Email tidak benar-benar dikirim: tes membaca kotakSuratUji (utils/email.js). Akun uji: mfa_*.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { resetBatasLogin } = await import('../src/middlewares/batas-login.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { kotakSuratUji } = await import('../src/utils/email.js');

const app = createApp();
const PASSWORD = 'rahasia-uji-123';
const akun = {};
const EMAIL = { manager: 'manager.uji@contoh.id', kasir: 'kasir.uji@contoh.id' };

const hapusAkunUji = () => db('users').where('username', 'like', 'mfa\\_%').del();

before(async () => {
  await hapusAkunUji();
  const password_hash = await bcrypt.hash(PASSWORD, 4);
  const baris = await db('users')
    .insert(
      ['manager', 'manager2', 'kasir', 'waiters'].map((p) => ({
        nama: `MFA ${p}`,
        username: `mfa_${p}`,
        password_hash,
        peran: p === 'manager2' ? 'manager' : p,
      })),
    )
    .returning(['id', 'username', 'peran']);
  for (const b of baris) akun[b.username.slice(4)] = b;
});

after(async () => {
  await hapusAkunUji();
  await db.destroy();
});

beforeEach(async () => {
  resetBatasLogin();
  resetBatasPermintaan();
  kotakSuratUji.length = 0;
  const password_hash = await bcrypt.hash(PASSWORD, 4);
  await db('users').where('username', 'like', 'mfa\\_%').update({ email: null, password_hash, password_diubah_pada: null });
});

const login = (nama, tambahan = {}) =>
  request(app).post('/api/v1/auth/login').send({ username: `mfa_${nama}`, password: PASSWORD, ...tambahan });
const kirim = (tiket_mfa, email) => request(app).post('/api/v1/auth/mfa/send').send({ tiket_mfa, ...(email && { email }) });
const verifikasi = (tiket_mfa, kode) => request(app).post('/api/v1/auth/mfa/verify').send({ tiket_mfa, kode });
const me = (token) => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

/** Kode 6 digit di email terakhir yang dikirim ke alamat itu */
const kodeTerakhir = (email) => {
  const surat = kotakSuratUji.filter((s) => s.ke === email).at(-1);
  assert.ok(surat, `ada email ke ${email}`);
  return /^(\d{6}) adalah kode/.exec(surat.judul)[1];
};

/** Login pertama sampai selesai: isi email -> kode -> tiket akses */
const daftar = async (nama) => {
  const awal = (await login(nama)).body.data;
  assert.equal(awal.mfa, 'perlu_email');
  assert.equal((await kirim(awal.tiket_mfa, EMAIL[nama])).status, 200);
  const res = await verifikasi(awal.tiket_mfa, kodeTerakhir(EMAIL[nama]));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
};

test('peran tanpa MFA (waiters): login langsung mendapat tiket akses', async () => {
  const res = await login('waiters');
  assert.equal(res.status, 200);
  assert.ok(res.body.data.token);
  assert.equal(res.body.data.mfa, undefined);
  assert.equal(kotakSuratUji.length, 0);
});

test('login pertama manager: isi email, kode ke email itu, email tersimpan setelah kode benar, tiket 1 jam', async () => {
  const awal = (await login('manager')).body.data;
  assert.equal(awal.mfa, 'perlu_email');
  assert.equal(awal.token, undefined, 'belum ada tiket akses');
  assert.equal((await me(awal.tiket_mfa)).status, 401, 'tiket_mfa bukan tiket akses');
  assert.equal(kotakSuratUji.length, 0, 'belum ada email tujuan');

  assert.equal((await kirim(awal.tiket_mfa)).status, 400, 'email wajib saat login pertama');
  assert.equal((await kirim(awal.tiket_mfa, 'bukan-email')).status, 400);
  const res = await kirim(awal.tiket_mfa, 'Manager.Uji@Contoh.id');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.email, 'ma*********@contoh.id');
  assert.equal((await db('users').where({ id: akun.manager.id }).first()).email, null, 'belum tersimpan sebelum kode benar');

  const masuk = await verifikasi(awal.tiket_mfa, kodeTerakhir(EMAIL.manager));
  assert.equal(masuk.status, 200);
  assert.equal(masuk.body.data.expires_in, 3600, 'manager 1 jam');
  assert.equal(masuk.body.data.perangkat_token, undefined, 'manager tidak diingat perangkatnya');
  assert.equal(jwt.decode(masuk.body.data.token).mfa, true);
  assert.equal((await me(masuk.body.data.token)).status, 200);
  assert.equal((await db('users').where({ id: akun.manager.id }).first()).email, EMAIL.manager);
});

test('login berikutnya: kode langsung ke email tersimpan; sekali pakai; maks 5 salah; kirim ulang membatalkan kode lama', async () => {
  await daftar('manager');
  kotakSuratUji.length = 0;

  const l = (await login('manager')).body.data;
  assert.equal(l.mfa, 'perlu_kode');
  assert.equal(l.email, 'ma*********@contoh.id');
  const kodeLama = kodeTerakhir(EMAIL.manager);
  // Akun yang sudah punya email tidak bisa mengganti email dari sini
  assert.equal((await kirim(l.tiket_mfa, 'penyusup@contoh.id')).status, 409);

  const salah = await verifikasi(l.tiket_mfa, kodeLama === '000000' ? '111111' : '000000');
  assert.equal(salah.status, 401);
  assert.match(salah.body.message, /sisa 4 kali/);

  await kirim(l.tiket_mfa); // kirim ulang
  const kodeBaru = kodeTerakhir(EMAIL.manager);
  if (kodeBaru !== kodeLama) assert.equal((await verifikasi(l.tiket_mfa, kodeLama)).status, 401, 'kode lama batal');
  assert.equal((await verifikasi(l.tiket_mfa, kodeBaru)).status, 200);
  assert.equal((await verifikasi(l.tiket_mfa, kodeBaru)).status, 401, 'kode sekali pakai');

  // 5 kali salah: kode benar pun ditolak sampai minta kode baru
  resetBatasPermintaan(); // batas keseluruhan per akun (10 / 10 menit) diuji terpisah
  const l2 = (await login('manager')).body.data;
  const benar = kodeTerakhir(EMAIL.manager);
  const keliru = benar === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await verifikasi(l2.tiket_mfa, keliru);
  const habis = await verifikasi(l2.tiket_mfa, benar);
  assert.equal(habis.status, 401);
  assert.match(habis.body.message, /Kirim ulang kode/);

  // Kode kedaluwarsa (5 menit)
  const l3 = (await login('manager')).body.data;
  await db('kode_email').where({ user_id: akun.manager.id }).whereNull('dipakai_pada').update({ kedaluwarsa: db.raw("now() - interval '1 second'") });
  assert.equal((await verifikasi(l3.tiket_mfa, kodeTerakhir(EMAIL.manager))).status, 401);
});

test('kasir: tiket 12 jam, perangkat diingat 12 jam, login ulang tanpa kode, lupakan perangkat', async () => {
  const data = await daftar('kasir');
  assert.equal(data.expires_in, 12 * 3600);
  assert.ok(data.perangkat_token);
  assert.equal(data.perangkat_expires_in, 12 * 3600);
  kotakSuratUji.length = 0;

  const ingat = await login('kasir', { perangkat_token: data.perangkat_token });
  assert.equal(ingat.body.data.mfa, 'perangkat_diingat');
  assert.equal((await me(ingat.body.data.token)).status, 200);
  assert.equal(kotakSuratUji.length, 0, 'tidak ada email saat perangkat diingat');

  assert.equal((await login('kasir', { perangkat_token: 'x'.repeat(43) })).body.data.mfa, 'perlu_kode', 'token salah');
  await db('mfa_perangkat').where({ user_id: akun.kasir.id }).update({ kedaluwarsa: db.raw("now() - interval '1 minute'") });
  assert.equal((await login('kasir', { perangkat_token: data.perangkat_token })).body.data.mfa, 'perlu_kode', 'lewat 12 jam');

  await db('mfa_perangkat').where({ user_id: akun.kasir.id }).update({ kedaluwarsa: db.raw("now() + interval '1 hour'") });
  const lupa = await request(app)
    .post('/api/v1/auth/logout-device')
    .set('Authorization', `Bearer ${ingat.body.data.token}`)
    .send({ perangkat_token: data.perangkat_token });
  assert.equal(lupa.body.data.dilupakan, true);
  assert.equal((await login('kasir', { perangkat_token: data.perangkat_token })).body.data.mfa, 'perlu_kode');
});

test('email yang sudah dipakai akun lain ditolak', async () => {
  await daftar('manager');
  const awal = (await login('kasir')).body.data;
  const res = await kirim(awal.tiket_mfa, EMAIL.manager);
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'Email ini sudah dipakai akun lain');
});

test('tiket manager/kasir tanpa MFA ditolak; tiket palsu dan batas kirim ulang', async () => {
  for (const nama of ['manager', 'kasir']) {
    const tanpaMfa = jwt.sign({ peran: akun[nama].peran }, env.jwtSecret, { subject: String(akun[nama].id), expiresIn: '1h' });
    assert.equal((await me(tanpaMfa)).status, 401, nama);
  }
  const palsu = jwt.sign({ tujuan: 'mfa' }, 'bukan-rahasia-server', { subject: String(akun.manager.id), expiresIn: '5m' });
  assert.equal((await verifikasi(palsu, '123456')).status, 401);
  assert.equal((await kirim(palsu, 'a@contoh.id')).status, 401);

  const tiket = (await login('manager')).body.data.tiket_mfa;
  resetBatasPermintaan(); // kiriman dengan tiket palsu tadi ikut terhitung untuk akun ini
  const hasil = [];
  for (let i = 0; i < 6; i++) hasil.push((await kirim(tiket, EMAIL.manager)).status);
  assert.deepEqual(hasil, [200, 200, 200, 200, 200, 429]);
});

test('lupa password: jawaban sama untuk semua username, email hanya untuk manager/kasir yang punya email', async () => {
  const lupa = (username) => request(app).post('/api/v1/auth/password/forgot').send({ username });
  const tanpaAkun = await lupa('tidak_ada_sama_sekali');
  const waiters = await lupa('mfa_waiters');
  const kasirTanpaEmail = await lupa('mfa_kasir');
  assert.equal(tanpaAkun.status, 200);
  assert.deepEqual(waiters.body, tanpaAkun.body);
  assert.deepEqual(kasirTanpaEmail.body, tanpaAkun.body);
  assert.equal(kotakSuratUji.length, 0);

  await daftar('kasir');
  kotakSuratUji.length = 0;
  assert.deepEqual((await lupa('MFA_Kasir')).body, tanpaAkun.body);
  await new Promise((r) => setImmediate(r)); // email dikirim tanpa ditunggu
  const surat = kotakSuratUji.at(-1);
  assert.equal(surat.ke, EMAIL.kasir);
  assert.match(surat.teks, /\/reset-password\?token=[\w-]{43}/);
});

test('reset password: password baru berlaku, sesi dan perangkat lama berakhir, tautan sekali pakai', async () => {
  const lama = await daftar('kasir');
  await request(app).post('/api/v1/auth/password/forgot').send({ username: 'mfa_kasir' });
  await new Promise((r) => setImmediate(r));
  const token = /token=([\w-]+)/.exec(kotakSuratUji.at(-1).teks)[1];
  const reset = (body) => request(app).post('/api/v1/auth/password/reset').send(body);

  assert.equal((await reset({ token, password: 'pendek' })).status, 400, 'minimal 8 karakter');
  assert.equal((await reset({ token: 'x'.repeat(43), password: 'sandi-baru-123' })).status, 400, 'token salah');
  // Detik berikutnya: tiket lama dibuat sebelum password diganti
  await new Promise((r) => setTimeout(r, 1100));
  const ok = await reset({ token, password: 'sandi-baru-123' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.username, 'mfa_kasir');
  assert.equal((await reset({ token, password: 'sandi-lain-456' })).status, 400, 'tautan sekali pakai');

  assert.equal((await me(lama.token)).status, 401, 'sesi lama berakhir');
  assert.equal((await login('kasir')).status, 401, 'password lama tidak berlaku');
  const baru = await request(app)
    .post('/api/v1/auth/login')
    .send({ username: 'mfa_kasir', password: 'sandi-baru-123', perangkat_token: lama.perangkat_token });
  assert.equal(baru.status, 200);
  assert.equal(baru.body.data.mfa, 'perlu_kode', 'perangkat yang diingat ikut dilupakan');
});

test('reset email oleh manager: hanya manager, bukan akun sendiri, kasir mengisi email baru', async () => {
  const kasir = await daftar('kasir');
  const manager = await daftar('manager');
  const sebagai = (token) => ({ post: (url) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${token}`) });

  assert.equal((await sebagai(kasir.token).post(`/auth/mfa/reset/${akun.manager.id}`)).status, 403, 'kasir tidak boleh');
  assert.equal((await sebagai(manager.token).post(`/auth/mfa/reset/${akun.manager.id}`)).status, 409, 'akun sendiri');
  assert.equal((await sebagai(manager.token).post(`/auth/mfa/reset/${akun.waiters.id}`)).status, 409, 'tanpa MFA');
  assert.equal((await sebagai(manager.token).post('/auth/mfa/reset/999999999')).status, 404);

  const reset = await sebagai(manager.token).post(`/auth/mfa/reset/${akun.kasir.id}`);
  assert.equal(reset.status, 200);
  assert.equal(reset.body.data.email, null);
  assert.equal((await login('kasir', { perangkat_token: kasir.perangkat_token })).body.data.mfa, 'perlu_email');
});

test('login dengan email: manager/kasir yang emailnya terdaftar, tetap sandi + kode; peran lain tidak', async () => {
  const masuk = (idAtauEmail, password = PASSWORD) => request(app).post('/api/v1/auth/login').send({ username: idAtauEmail, password });
  // Email belum terdaftar -> sama seperti akun tidak ada
  assert.equal((await masuk(EMAIL.manager)).status, 401);

  await daftar('manager');
  kotakSuratUji.length = 0;
  // Huruf besar dan spasi dirapikan; sandi salah tetap 401 dengan pesan yang sama
  const salah = await masuk(` ${EMAIL.manager.toUpperCase()} `, 'sandi-salah-sekali');
  assert.equal(salah.status, 401);
  const awal = await masuk(` ${EMAIL.manager.toUpperCase()} `);
  assert.equal(awal.status, 200, JSON.stringify(awal.body));
  assert.equal(awal.body.data.mfa, 'perlu_kode', 'email + sandi tetap minta kode');
  const res = await verifikasi(awal.body.data.tiket_mfa, kodeTerakhir(EMAIL.manager));
  assert.equal(res.body.data.user.username, 'mfa_manager');

  // Peran tanpa MFA tidak bisa masuk lewat email walau kolom email terisi
  await db('users').where({ id: akun.waiters.id }).update({ email: 'waiters.uji@contoh.id' });
  assert.equal((await masuk('waiters.uji@contoh.id')).status, 401);
  await db('users').where({ id: akun.waiters.id }).update({ email: null });

  // Lupa sandi juga bisa dengan email
  kotakSuratUji.length = 0;
  await request(app).post('/api/v1/auth/password/forgot').send({ username: EMAIL.manager });
  await new Promise((r) => setImmediate(r));
  assert.equal(kotakSuratUji.at(-1)?.ke, EMAIL.manager);
});
