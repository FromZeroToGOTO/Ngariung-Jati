import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');

const app = createApp();

after(() => db.destroy());

test('GET /api/v1/health merespons 200', async () => {
  const res = await request(app).get('/api/v1/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'success');
  assert.ok(['up', 'down'].includes(res.body.data.database));
});

test('endpoint tidak dikenal merespons 404 dengan format standar', async () => {
  const res = await request(app).get('/api/v1/tidak-ada');
  assert.equal(res.status, 404);
  assert.equal(res.body.status, 'fail');
});

test('body JSON rusak merespons 400', async () => {
  const res = await request(app)
    .post('/api/v1/health')
    .set('Content-Type', 'application/json')
    .send('{rusak');
  assert.equal(res.status, 400);
});
