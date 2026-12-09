/**
 * Tes input aneh yang dulu membuat server error 500 (temuan review W2, 28 Nov 2026):
 *   - karakter NUL (\u0000) di alamat, query, dan isi JSON -> 400 untuk SEMUA endpoint (tolak-karakter-nul.js)
 *   - alasan_batal dihitung per karakter seperti database: emoji = 1 karakter
 *
 * Data uji: akun nul_* dihapus di akhir. Tidak ada data lain yang diubah.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { resetBatasLogin } = await import('../src/middlewares/batas-login.js');

const app = createApp();
let tiketManager;

before(async () => {
  await db('users').where('username', 'like', 'nul\\_%').del();
  const [akun] = await db('users')
    .insert({ nama: 'NUL Manager', username: 'nul_manager', password_hash: 'x', peran: 'manager' })
    .returning('id');
  tiketManager = jwt.sign({ peran: 'manager', mfa: true }, env.jwtSecret, { subject: String(akun.id), expiresIn: '1h' });
});

after(async () => {
  resetBatasLogin();
  await db('users').where('username', 'like', 'nul\\_%').del();
  await db.destroy();
});

const ditolakNul = (res, field) => {
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(res.body.message, 'Input tidak valid');
  assert.equal(res.body.errors[0].field, field);
  assert.match(res.body.errors[0].message, /karakter yang tidak didukung/);
};

test('NUL di query dan alamat (publik, tanpa login) -> 400, bukan 500', async () => {
  ditolakNul(await request(app).get('/api/v1/public/menu?cari=%00'), 'url');
  ditolakNul(await request(app).get('/api/v1/public/menu?cari=ab%00c'), 'url');
  ditolakNul(await request(app).get('/api/v1/public/tables/abc%00def'), 'url');
  ditolakNul(await request(app).get('/api/v1/public/queue/%00'), 'url');
});

test('NUL di isi JSON (juga bertingkat dan di nama kunci) -> 400 dengan nama field', async () => {
  ditolakNul(await request(app).post('/api/v1/auth/login').send({ username: 'a\u0000b', password: 'x' }), 'username');
  ditolakNul(
    await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tiketManager}`)
      .send({ dining_session_id: 1, items: [{ menu_variant_id: 1, jumlah: 1, catatan: 'pedas\u0000' }] }),
    'items.0.catatan',
  );
  ditolakNul(await request(app).post('/api/v1/auth/login').send({ 'user\u0000': 'a' }), 'user\u0000');
  // Teks mentah berisi \u0000 (escape JSON) juga terbaca sebagai NUL
  const mentah = await request(app)
    .post('/api/v1/auth/login')
    .set('Content-Type', 'application/json')
    .send('{"username":"manager1","password":"x\\u0000"}');
  ditolakNul(mentah, 'password');
});

test('JSON sangat bertingkat tidak membuat server error', async () => {
  const dalam = `${'['.repeat(5000)}"x\\u0000"${']'.repeat(5000)}`;
  const res = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send(`{"a":${dalam}}`);
  assert.equal(res.status, 400);
});

test('teks normal tetap diterima: emoji, huruf Indonesia, %20, tanda baca', async () => {
  const menu = await request(app).get('/api/v1/public/menu?cari=nasi%20liwet');
  assert.equal(menu.status, 200);
  const emoji = await request(app).get(`/api/v1/public/menu?cari=${encodeURIComponent('sambal 🌶️ "pedas" & 100%')}`);
  assert.equal(emoji.status, 200);
  // Login salah tetap 401 (bukan 400): password berisi emoji dan tanda baca biasa
  const login = await request(app).post('/api/v1/auth/login').send({ username: 'nul_tidak_ada', password: 'pässwörd 😀 %00' });
  assert.equal(login.status, 401);
});

test('alasan_batal dihitung per karakter seperti database: 2 emoji ditolak 400, 3 emoji lolos validasi', async () => {
  const batal = (alasan) =>
    request(app).patch('/api/v1/orders/999999999/cancel').set('Authorization', `Bearer ${tiketManager}`).send({ alasan_batal: alasan });

  const dua = await batal('😀😀');
  assert.equal(dua.status, 400);
  assert.equal(dua.body.errors[0].field, 'alasan_batal');
  assert.match(dua.body.errors[0].message, /3/);

  // Lolos validasi -> sampai ke pencarian pesanan (tidak ada) -> 404, bukan 400 atau 500
  assert.equal((await batal('😀😀😀')).status, 404);
  assert.equal((await batal('  ab  ')).status, 400);
  assert.equal((await batal('🍗'.repeat(200))).status, 404);
  assert.equal((await batal('🍗'.repeat(201))).status, 400);

  const item = await request(app)
    .patch('/api/v1/orders/999999999/items/1/cancel')
    .set('Authorization', `Bearer ${tiketManager}`)
    .send({ alasan_batal: '😀😀' });
  assert.equal(item.status, 400);
});
