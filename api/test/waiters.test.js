/**
 * Tes layar waiters (kontrak API kelompok G):
 *   POST /orders, GET /orders, GET /orders/cancelled-items, PATCH /orders/:id/items/:itemId/informed
 *
 * Yang diuji:
 *   - waiters mencatat pesanan: aturan sama dengan QR (menu habis, kunjungan selesai), tanpa batas 429,
 *     pencatat tersimpan, kabar ke dapur
 *   - daftar pesanan: filter, urutan antar (paling lama siap di atas), harga dan total, halaman
 *   - "Perlu disampaikan": menu yang dibatalkan muncul sampai waiters menekan "Sudah disampaikan"
 *
 * Data uji: meja WT*, menu "Uji WT", akun wt_*, dihapus di akhir.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const tiket = {};
const meja = {};
const varian = {};
let idMenuHabis;
let server;
let realtime;
let alamat;
const semuaSoket = [];

const hapusKunjunganUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'WT%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'WT%').update({ gabung_dengan: null, status: 'kosong' });
};

const hapusDataUji = async () => {
  await hapusKunjunganUji();
  await db('tables').where('nomor', 'like', 'WT%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji WT%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji WT%').del();
  await db('users').where('username', 'like', 'wt\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `WT ${peran}`, username: `wt_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  const baris = await db('tables')
    .insert(['WT1', 'WT2'].map((nomor) => ({ nomor, area: 'indoor', kapasitas: 4, qr_token: `wtqr${crypto.randomBytes(18).toString('base64url')}` })))
    .returning(['id', 'nomor', 'qr_token']);
  for (const m of baris) meja[m.nomor] = m;

  for (const [kunci, nama, harga, tersedia] of [
    ['ayam', 'Uji WT Ayam', 30000, true],
    ['teh', 'Uji WT Teh', 6000, true],
    ['belut', 'Uji WT Belut', 20000, false],
  ]) {
    const [m] = await db('menu_items').insert({ nama, kategori: 'makanan', kelas_masak: 'normal', tersedia }).returning('id');
    if (!tersedia) idMenuHabis = m.id;
    [{ id: varian[kunci] }] = await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Reguler', harga }).returning('id');
  }

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(hapusKunjunganUji);

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await hapusDataUji();
  await db.destroy();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const waiters = sebagai('waiters');
const dapur = sebagai('dapur');

const bukaMeja = async (nomor) => {
  const res = await sebagai('penerima_tamu').post('/sessions', { table_ids: [meja[nomor].id], jumlah_orang: 3 });
  assert.equal(res.status, 201);
  return res.body.data;
};
const catat = (idKunjungan, items = [{ menu_variant_id: varian.ayam, jumlah: 1 }], ubah = {}) =>
  waiters.post('/orders', { dining_session_id: idKunjungan, items, ...ubah });

const hp = (auth) =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(socket);
    socket.once('connect', () => selesai(socket));
    socket.once('connect_error', gagal);
  });
const tungguEvent = (socket, nama, syarat = () => true, batasMs = 3000) =>
  new Promise((selesai, gagal) => {
    const pewaktu = setTimeout(() => {
      socket.off(nama, cek);
      gagal(new Error(`event ${nama} tidak datang`));
    }, batasMs);
    function cek(isi) {
      if (!syarat(isi)) return;
      clearTimeout(pewaktu);
      socket.off(nama, cek);
      selesai(isi);
    }
    socket.on(nama, cek);
  });
const join = (socket, permintaan) => new Promise((selesai) => socket.emit('join', permintaan, selesai));

// ------------------------------------------------------------------ POST /orders

test('waiters mencatat pesanan: masuk dapur dengan nama pencatat, tanpa batas 429', async () => {
  const k = await bukaMeja('WT1');
  const hpDapur = await hp({ token: tiket.dapur });
  const kabar = tungguEvent(hpDapur, 'pesanan:baru', (isi) => isi.meja.includes('WT1'));

  const res = await catat(k.id, [{ menu_variant_id: varian.ayam, jumlah: 2, catatan: 'tidak pedas' }], { catatan: 'Untuk anak' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.data.meja, 'WT1');
  assert.equal(res.body.data.total, 60000);
  assert.equal((await kabar).sumber, 'waiters');
  const tersimpan = await db('orders').where({ id: res.body.data.id }).first();
  assert.equal(tersimpan.sumber, 'waiters');
  assert.ok(tersimpan.dicatat_oleh);

  for (let i = 0; i < 6; i += 1) assert.equal((await catat(k.id)).status, 201, 'pesanan susulan tanpa batas');
});

test('waiters mencatat pesanan: HP tamu di meja itu dikabari pesanan:status (diterima)', async () => {
  const k = await bukaMeja('WT1');
  const hpTamu = await hp({});
  assert.deepEqual(await join(hpTamu, { tipe: 'kunjungan', token: k.token }), { ok: true });
  const kabar = tungguEvent(hpTamu, 'pesanan:status');

  const res = await catat(k.id);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const isi = await kabar;
  assert.equal(isi.id, res.body.data.id);
  assert.equal(isi.status, 'diterima');
  assert.deepEqual(isi.meja, ['WT1']);
});

test('waiters mencatat pesanan: hak akses dan aturan yang sama dengan QR', async () => {
  const k = await bukaMeja('WT1');
  for (const peran of ['penerima_tamu', 'dapur', 'kasir']) {
    assert.equal((await sebagai(peran).post('/orders', { dining_session_id: k.id, items: [{ menu_variant_id: varian.ayam, jumlah: 1 }] })).status, 403, peran);
  }
  assert.equal((await sebagai('manager').post('/orders', { dining_session_id: k.id, items: [{ menu_variant_id: varian.teh, jumlah: 1 }] })).status, 201);
  assert.equal((await waiters.post('/orders', { items: [{ menu_variant_id: varian.ayam, jumlah: 1 }] })).status, 400);

  const habis = await catat(k.id, [{ menu_variant_id: varian.belut, jumlah: 1 }]);
  assert.equal(habis.status, 409);
  assert.deepEqual(habis.body.errors, [{ field: 'items[0]', message: 'Uji WT Belut sedang habis' }]);

  assert.equal((await catat(999999999)).status, 404);
  // Kunjungan tanpa pesanan bisa langsung diselesaikan; setelah itu tidak bisa memesan lagi
  const lain = await bukaMeja('WT2');
  assert.equal((await sebagai('penerima_tamu').patch(`/sessions/${lain.id}/finish`)).status, 200);
  const selesai = await catat(lain.id, [{ menu_variant_id: varian.teh, jumlah: 1 }]);
  assert.equal(selesai.status, 409);
  assert.equal(selesai.body.message, 'Kunjungan sudah selesai');
  assert.ok(idMenuHabis);
});

// ------------------------------------------------------------------ GET /orders

test('daftar pesanan: filter, urutan antar, harga, total, pencatat, dan halaman', async () => {
  const a = await bukaMeja('WT1');
  const b = await bukaMeja('WT2');
  const p1 = (await catat(a.id, [{ menu_variant_id: varian.ayam, jumlah: 1 }, { menu_variant_id: varian.teh, jumlah: 2 }])).body.data;
  const p2 = (await catat(b.id)).body.data;
  const p3 = (
    await request(app)
      .post(`/api/v1/public/tables/${meja.WT1.qr_token}/orders`)
      .send({ items: [{ menu_variant_id: varian.teh, jumlah: 1 }], session_token: a.token })
  ).body.data;

  // p2 siap lebih dulu daripada p1
  await dapur.patch(`/orders/${p2.id}/status`, { status: 'siap_saji' });
  await dapur.patch(`/orders/${p1.id}/status`, { status: 'siap_saji' });
  await sebagai('penerima_tamu')
    .patch(`/orders/${p1.id}/items/${p1.items[1].id}/cancel`, { alasan_batal: 'Salah ukuran' })
    .then((r) => assert.equal(r.status, 403, 'penerima tamu tidak menghapus menu'));

  const siap = (await waiters.get('/orders?status=siap_saji&limit=100')).body.data.items.filter((p) => [p1.id, p2.id].includes(p.id));
  assert.deepEqual(
    siap.map((p) => p.id),
    [p2.id, p1.id],
    'paling lama siap di atas',
  );

  const mejaA = (await sebagai('kasir').get(`/orders?dining_session_id=${a.id}`)).body.data;
  assert.equal(mejaA.meta.total, 2);
  const [terbaru, lama] = mejaA.items;
  assert.equal(terbaru.id, p3.id, 'terbaru di atas');
  assert.equal(terbaru.sumber, 'qr_meja');
  assert.equal(terbaru.dicatat_oleh, null);
  assert.equal(lama.dicatat_oleh, 'WT waiters');
  assert.deepEqual(lama.meja, ['WT1']);
  assert.equal(lama.total, 42000);
  assert.deepEqual(
    lama.items.map((i) => [i.nama_menu, i.harga_satuan, i.subtotal]),
    [
      ['Uji WT Ayam', 30000, 30000],
      ['Uji WT Teh', 6000, 12000],
    ],
  );

  const hal = (await waiters.get(`/orders?dining_session_id=${a.id}&limit=1&page=2`)).body.data;
  assert.deepEqual(hal.meta, { page: 2, limit: 1, total: 2 });
  assert.equal(hal.items[0].id, p1.id);
  assert.equal((await waiters.get('/orders?sumber=qr_meja&limit=100')).body.data.items.every((p) => p.sumber === 'qr_meja'), true);
  assert.equal((await sebagai('penerima_tamu').get('/orders')).status, 403);
  assert.equal((await waiters.get('/orders?status=entah')).status, 400);
});

// ------------------------------------------------------------------ Perlu disampaikan

test('perlu disampaikan: menu batal muncul sampai waiters memberi tahu meja', async () => {
  const k = await bukaMeja('WT2');
  const p = (await catat(k.id, [{ menu_variant_id: varian.ayam, jumlah: 1 }, { menu_variant_id: varian.teh, jumlah: 3 }])).body.data;
  const [ayam, teh] = p.items;
  assert.equal((await dapur.patch(`/orders/${p.id}/items/${teh.id}/cancel`, { alasan_batal: 'Habis' })).status, 200);

  const daftar = (await waiters.get('/orders/cancelled-items')).body.data.items.filter((i) => i.order_id === p.id);
  assert.deepEqual(daftar, [
    {
      id: teh.id,
      order_id: p.id,
      meja: ['WT2'],
      nama_menu: 'Uji WT Teh',
      nama_varian: 'Reguler',
      jumlah: 3,
      alasan_batal: 'Habis',
      dibatalkan_oleh: 'WT dapur',
      waktu_batal: daftar[0].waktu_batal,
    },
  ]);
  assert.ok(daftar[0].waktu_batal);

  const res = await waiters.patch(`/orders/${p.id}/items/${teh.id}/informed`);
  assert.equal(res.status, 200);
  assert.ok(res.body.data.waktu_disampaikan);
  assert.equal((await waiters.get('/orders/cancelled-items')).body.data.items.some((i) => i.id === teh.id), false, 'hilang dari daftar');
  const sudah = (await waiters.get('/orders/cancelled-items?disampaikan=true')).body.data.items.find((i) => i.id === teh.id);
  assert.ok(sudah.waktu_disampaikan);

  const lagi = await waiters.patch(`/orders/${p.id}/items/${teh.id}/informed`);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Pembatalan ini sudah disampaikan');
  const bukanBatal = await waiters.patch(`/orders/${p.id}/items/${ayam.id}/informed`);
  assert.equal(bukanBatal.status, 409);
  assert.equal(bukanBatal.body.message, 'Menu ini tidak dibatalkan');
  assert.equal((await waiters.patch(`/orders/${p.id}/items/999999999/informed`)).status, 404);
  assert.equal((await dapur.get('/orders/cancelled-items')).status, 403);
});
