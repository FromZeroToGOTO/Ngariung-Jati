import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import Joi from 'joi';
import request from 'supertest';

// Harus diatur SEBELUM modul aplikasi dimuat (env.js membacanya saat import)
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { validate } = await import('../src/middlewares/validate.js');
const { errorHandler } = await import('../src/middlewares/error-handler.js');

after(() => db.destroy());

// App kecil khusus uji middleware validate
const appUji = () => {
  const app = express();
  app.use(express.json());
  app.post(
    '/uji',
    validate({
      body: Joi.object({
        nama: Joi.string().min(2).required(),
        jumlah_orang: Joi.number().integer().min(1).max(30).required(),
      }),
    }),
    (req, res) => res.json({ status: 'success', data: req.body }),
  );
  app.use(errorHandler);
  return app;
};

test('validasi gagal: 400 dengan pesan per field berbahasa Indonesia', async () => {
  const res = await request(appUji()).post('/uji').send({ jumlah_orang: 40 });

  assert.equal(res.status, 400);
  assert.equal(res.body.status, 'fail');
  assert.equal(res.body.message, 'Input tidak valid');
  assert.deepEqual(res.body.errors, [
    { field: 'nama', message: 'nama wajib diisi' },
    { field: 'jumlah_orang', message: 'jumlah_orang maksimal 30' },
  ]);
});

test('validasi lolos: field asing dibuang dan angka dikonversi', async () => {
  const res = await request(appUji()).post('/uji').send({ nama: 'Budi', jumlah_orang: '5', iseng: true });

  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { nama: 'Budi', jumlah_orang: 5 });
});

test('body lebih dari 1 MB: 413 dengan format fail, bukan 500', async () => {
  const besar = JSON.stringify({ isi: 'x'.repeat(1.1 * 1024 * 1024) });
  const res = await request(createApp())
    .post('/api/v1/health')
    .set('Content-Type', 'application/json')
    .send(besar);

  assert.equal(res.status, 413);
  assert.deepEqual(res.body, { status: 'fail', message: 'Data yang dikirim terlalu besar' });
});
