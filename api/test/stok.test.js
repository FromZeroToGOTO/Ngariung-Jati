/**
 * Tes stok porsi per ukuran menu (migration 013, kontrak API kelompok L): GET /stock, GET /stock/logs, PATCH /stock/:id.
 *
 * Yang diuji:
 *   - hak akses: semua staf melihat, hanya dapur dan manager mengubah, tanpa login 401
 *   - aktifkan (stok awal), tambah, kurangi (wajib alasan, tidak boleh melebihi sisa), habiskan, nonaktifkan
 *   - tingkat peringatan 15 / 10 / 5 / 0; stok 0 -> otomatis habis, diisi lagi -> tersedia
 *   - setiap perubahan tercatat di riwayat beserta siapa dan alasannya
 *   - pesanan masuk dapur mengurangi stok; melebihi sisa ditolak (pelanggan tanpa angka, staf dengan angka);
 *     stok 0 -> habis otomatis; menu batal mengembalikan stok, kecuali staf memilih tidak
 *   - real-time: stok:berubah ke staf, stok:peringatan ke dapur saat turun menyentuh 5 dan saat habis
 *
 * Data uji: menu "Uji SK ...", meja SK1, akun sk_*, dihapus di akhir.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { tingkatStok, peringatanStok } = await import('../src/services/stok.service.js');
const { initRealtime } = await import('../src/realtime/socket.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const tiket = {};
const varian = {}; // nama -> id
let meja; // { id, qr_token } meja SK1
const semuaSoket = [];
let server;
let realtime;
let alamat;

const hapusDataUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'SK%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('stock_logs').whereIn('order_id', idPesanan).del();
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'SK%').del();
  const idMenu = db('menu_items').whereILike('nama', 'Uji SK%').select('id');
  const idVarian = db('menu_variants').whereIn('menu_item_id', idMenu).select('id');
  await db('stock_logs').whereIn('menu_variant_id', idVarian).del();
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').whereILike('nama', 'Uji SK%').del();
  await db('users').where('username', 'like', 'sk\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `SK ${peran}`, username: `sk_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  const [m] = await db('menu_items').insert({ nama: 'Uji SK Nila', kategori: 'makanan', kelas_masak: 'normal' }).returning('id');
  const v = await db('menu_variants')
    .insert([
      { menu_item_id: m.id, nama: 'Sedang', harga: 50000 },
      { menu_item_id: m.id, nama: 'Besar', harga: 85000 },
    ])
    .returning(['id', 'nama']);
  for (const x of v) varian[x.nama] = x.id;
  const [teh] = await db('menu_items').insert({ nama: 'Uji SK Teh', kategori: 'minuman', kelas_masak: 'cepat' }).returning('id');
  [{ id: varian.Teh }] = await db('menu_variants').insert({ menu_item_id: teh.id, nama: 'Reguler', harga: 5000 }).returning('id');
  const [kecil] = await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Kecil', harga: 30000 }).returning('id');
  varian.Kecil = kecil.id;
  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
  [meja] = await db('tables').insert({ nomor: 'SK1', area: 'indoor', kapasitas: 4, qr_token: `skqr${Date.now()}abcdefgh` }).returning(['id', 'qr_token']);
});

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
const dapur = sebagai('dapur');
const barisStok = async (id) => (await dapur.get('/stock')).body.data.items.find((i) => i.menu_variant_id === id);

test('tingkat peringatan: 15 menipis, 10 rendah, 5 kritis, 0 habis', () => {
  assert.deepEqual(
    [null, 0, 1, 5, 6, 10, 11, 15, 16].map(tingkatStok),
    [null, 'habis', 'kritis', 'kritis', 'rendah', 'rendah', 'menipis', 'menipis', 'aman'],
  );
});

test('hak akses: semua staf melihat, hanya dapur dan manager mengubah', async () => {
  assert.equal((await request(app).get('/api/v1/stock')).status, 401);
  for (const peran of PERAN) assert.equal((await sebagai(peran).get('/stock')).status, 200, peran);
  for (const peran of ['penerima_tamu', 'waiters', 'kasir']) {
    assert.equal((await sebagai(peran).patch(`/stock/${varian.Sedang}`, { aksi: 'aktifkan', jumlah: 5 })).status, 403, peran);
  }
  assert.equal((await dapur.patch('/stock/999999999', { aksi: 'aktifkan', jumlah: 5 })).status, 404);
});

test('aktifkan, tambah, kurangi, habiskan: stok, ketersediaan, dan riwayat', async () => {
  const id = varian.Sedang;
  // Belum dihitung: tidak tampil di daftar biasa, tampil dengan ?semua=true
  assert.equal(await barisStok(id), undefined);
  const semua = (await dapur.get('/stock?semua=true')).body.data.items.find((i) => i.menu_variant_id === id);
  assert.equal(semua.stok, null);
  assert.equal((await dapur.patch(`/stock/${id}`, { aksi: 'tambah', jumlah: 3 })).body.message, 'Stok ukuran menu ini belum dihitung');

  // Validasi
  assert.equal((await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan' })).status, 400, 'stok awal wajib');
  assert.equal((await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: -1 })).status, 400);
  assert.equal((await dapur.patch(`/stock/${id}`, { aksi: 'buang', jumlah: 1 })).status, 400);

  const aktif = await sebagai('manager').patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: 20 });
  assert.equal(aktif.status, 200, JSON.stringify(aktif.body));
  assert.deepEqual([aktif.body.data.stok, aktif.body.data.tingkat, aktif.body.data.tersedia], [20, 'aman', true]);
  assert.equal((await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: 5 })).status, 409, 'sudah dihitung');

  assert.equal((await dapur.patch(`/stock/${id}`, { aksi: 'kurangi', jumlah: 2 })).status, 400, 'kurangi wajib alasan');
  const kurang = await dapur.patch(`/stock/${id}`, { aksi: 'kurangi', jumlah: 12, alasan: 'Salah hitung pagi' });
  assert.deepEqual([kurang.body.data.stok, kurang.body.data.tingkat], [8, 'rendah']);
  const lebih = await dapur.patch(`/stock/${id}`, { aksi: 'kurangi', jumlah: 9, alasan: 'Coba' });
  assert.equal(lebih.status, 409);
  assert.equal(lebih.body.message, 'Stok Uji SK Nila (Sedang) tinggal 8');

  assert.equal((await dapur.patch(`/stock/${id}`, { aksi: 'habiskan' })).status, 400, 'habiskan wajib alasan');
  const habis = await dapur.patch(`/stock/${id}`, { aksi: 'habiskan', alasan: 'Ikannya tidak segar' });
  assert.deepEqual([habis.body.data.stok, habis.body.data.tingkat, habis.body.data.tersedia], [0, 'habis', false]);
  assert.equal((await db('menu_variants').where({ id }).first('tersedia')).tersedia, false, 'otomatis habis');

  const isi = await dapur.patch(`/stock/${id}`, { aksi: 'tambah', jumlah: 4 });
  assert.deepEqual([isi.body.data.stok, isi.body.data.tingkat, isi.body.data.tersedia], [4, 'kritis', true], 'diisi lagi -> tersedia');

  const { ringkasan } = (await dapur.get('/stock')).body.data;
  assert.ok(ringkasan.dihitung >= 1 && ringkasan.kritis >= 1);

  const riwayat = (await sebagai('waiters').get(`/stock/logs?menu_variant_id=${id}`)).body.data;
  assert.deepEqual(
    riwayat.items.map((l) => [l.jenis, l.perubahan, l.stok_setelah, l.alasan, l.peran, l.oleh]),
    [
      ['tambah', 4, 4, null, 'dapur', 'SK dapur'],
      ['habiskan', -8, 0, 'Ikannya tidak segar', 'dapur', 'SK dapur'],
      ['kurangi', -12, 8, 'Salah hitung pagi', 'dapur', 'SK dapur'],
      ['aktifkan', 20, 20, null, 'manager', 'SK manager'],
    ],
  );
  assert.equal(riwayat.meta.total, 4);
});

test('nonaktifkan: stok kembali tidak dihitung (tanpa batas)', async () => {
  const id = varian.Besar;
  await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: 7 });
  const res = await dapur.patch(`/stock/${id}`, { aksi: 'nonaktifkan' });
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.data.stok, res.body.data.tingkat], [null, null]);
  assert.equal(await barisStok(id), undefined, 'tidak tampil lagi di daftar stok');
  const [log] = (await dapur.get(`/stock/logs?menu_variant_id=${id}`)).body.data.items;
  assert.deepEqual([log.jenis, log.stok_setelah], ['nonaktifkan', null]);

  // Berhenti dihitung saat stok 0 = tanpa batas: ukuran itu bisa dipesan lagi
  await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: 0 });
  assert.equal((await db('menu_variants').where({ id }).first('tersedia')).tersedia, false, 'stok awal 0 -> habis');
  const lepas = await dapur.patch(`/stock/${id}`, { aksi: 'nonaktifkan' });
  assert.deepEqual([lepas.body.data.stok, lepas.body.data.tersedia], [null, true]);

  // Habis yang ditandai manual saat stok masih ada tidak ikut berubah
  await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: 5 });
  await db('menu_variants').where({ id }).update({ tersedia: false });
  const manual = await dapur.patch(`/stock/${id}`, { aksi: 'nonaktifkan' });
  assert.equal(manual.body.data.tersedia, false);
  await db('menu_variants').where({ id }).update({ tersedia: true });
});

// ------------------------------------------------------------------ pesanan dan stok

/** Buka meja SK1 lalu masuk sebagai tamu lewat PIN. Hasil: { id, token } kunjungan */
const bukaMejaTamu = async () => {
  const k = (await sebagai('penerima_tamu').post('/sessions', { table_ids: [meja.id], jumlah_orang: 4 })).body.data;
  const akses = await request(app).post(`/api/v1/public/tables/${meja.qr_token}/access`).send({ pin: k.pin });
  return { id: k.id, token: akses.body.data.kunjungan.token };
};
const pesanTamu = (token, items) =>
  request(app).post(`/api/v1/public/tables/${meja.qr_token}/orders`).send({ session_token: token, items });

test('pesanan mengurangi stok, melebihi sisa ditolak, stok 0 habis otomatis, batal mengembalikan stok', async () => {
  const id = varian.Besar;
  await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: 3 });
  const kunjungan = await bukaMejaTamu();

  // Menu yang tidak dihitung stoknya (Teh) tetap bisa dipesan berapa pun
  const p1 = await pesanTamu(kunjungan.token, [
    { menu_variant_id: id, jumlah: 2 },
    { menu_variant_id: varian.Teh, jumlah: 9 },
  ]);
  assert.equal(p1.status, 201, JSON.stringify(p1.body));
  assert.equal((await barisStok(id)).stok, 1);
  const [log] = (await dapur.get(`/stock/logs?menu_variant_id=${id}`)).body.data.items;
  assert.deepEqual([log.jenis, log.perubahan, log.stok_setelah, log.peran, log.order_id], ['pesanan', -2, 1, 'pelanggan', p1.body.data.id]);

  // Melebihi sisa: pelanggan tidak diberi angka, waiters diberi angka; tidak ada yang berubah
  const lebih = await pesanTamu(kunjungan.token, [{ menu_variant_id: id, jumlah: 2 }]);
  assert.equal(lebih.status, 409);
  assert.deepEqual(lebih.body.errors, [{ field: 'items[0]', message: 'Uji SK Nila (Besar) tinggal sedikit, kurangi jumlahnya' }]);
  const lebihStaf = await sebagai('waiters').post('/orders', { dining_session_id: kunjungan.id, items: [{ menu_variant_id: id, jumlah: 2 }] });
  assert.equal(lebihStaf.status, 409);
  assert.equal(lebihStaf.body.errors[0].message, 'Uji SK Nila (Besar) tinggal 1');
  assert.equal((await barisStok(id)).stok, 1, 'pesanan yang ditolak tidak mengurangi stok');

  // Porsi terakhir oleh waiters: stok 0 -> otomatis habis, pesanan berikutnya ditolak sebagai habis
  const p2 = await sebagai('waiters').post('/orders', { dining_session_id: kunjungan.id, items: [{ menu_variant_id: id, jumlah: 1 }] });
  assert.equal(p2.status, 201, JSON.stringify(p2.body));
  const habis = await barisStok(id);
  assert.deepEqual([habis.stok, habis.tingkat, habis.tersedia], [0, 'habis', false]);
  assert.equal((await pesanTamu(kunjungan.token, [{ menu_variant_id: id, jumlah: 1 }])).body.message, 'Beberapa menu sedang habis');

  // Batal oleh tamu (belum dimasak): stok kembali, ukuran bisa dipesan lagi
  const itemP1 = p1.body.data.items.find((i) => i.nama_varian === 'Besar');
  const batalTamu = await request(app)
    .patch(`/api/v1/public/sessions/${kunjungan.token}/orders/${p1.body.data.id}/items/${itemP1.id}/cancel`)
    .send({ alasan_batal: 'Salah pencet' });
  assert.equal(batalTamu.status, 200, JSON.stringify(batalTamu.body));
  const kembali = await barisStok(id);
  assert.deepEqual([kembali.stok, kembali.tersedia], [2, true]);

  // Batal oleh dapur tanpa mengembalikan stok (mis. makanannya sudah tersentuh)
  const tanpa = await dapur.patch(`/orders/${p2.body.data.id}/cancel`, { alasan_batal: 'Jatuh di dapur', kembalikan_stok: false });
  assert.equal(tanpa.status, 200, JSON.stringify(tanpa.body));
  assert.equal((await barisStok(id)).stok, 2, 'stok tidak kembali');

  const riwayat = (await dapur.get(`/stock/logs?menu_variant_id=${id}`)).body.data.items.map((l) => [l.jenis, l.perubahan, l.peran]);
  assert.deepEqual(riwayat.slice(0, 3), [
    ['batal', 2, 'pelanggan'],
    ['pesanan', -1, 'waiters'],
    ['pesanan', -2, 'pelanggan'],
  ]);
});

// ------------------------------------------------------------------ real-time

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

test('peringatan hanya saat turun menyentuh 5 atau 0, sekali per lewat batas', () => {
  assert.deepEqual(
    [
      [6, 5],
      [5, 4],
      [9, 3],
      [3, 0],
      [0, 0],
      [null, 4],
      [null, 0],
      [2, 8],
      [20, 16],
      [7, null],
    ].map(([a, b]) => peringatanStok(a, b)),
    ['kritis', null, 'kritis', 'habis', null, 'kritis', 'habis', null, null, null],
  );
});

test('real-time: stok:berubah ke semua staf, stok:peringatan ke dapur di 5 dan saat habis', async () => {
  const id = varian.Kecil;
  const hpWaiters = await hp({ token: tiket.waiters });
  const hpDapur = await hp({ token: tiket.dapur });
  const cocok = (isi) => isi.menu_variant_id === id;

  const berubah = tungguEvent(hpWaiters, 'stok:berubah', (isi) => isi.items.some((i) => i.menu_variant_id === id && i.stok === 6));
  await dapur.patch(`/stock/${id}`, { aksi: 'aktifkan', jumlah: 6 });
  const { items } = await berubah;
  assert.equal(items.find((i) => i.menu_variant_id === id).tingkat, 'rendah');

  const kritis = tungguEvent(hpDapur, 'stok:peringatan', cocok);
  await dapur.patch(`/stock/${id}`, { aksi: 'kurangi', jumlah: 1, alasan: 'Uji peringatan' });
  const isiKritis = await kritis;
  assert.deepEqual([isiKritis.peringatan, isiKritis.stok, isiKritis.nama_menu], ['kritis', 5, 'Uji SK Nila']);

  const habis = tungguEvent(hpDapur, 'stok:peringatan', (isi) => cocok(isi) && isi.peringatan === 'habis');
  await dapur.patch(`/stock/${id}`, { aksi: 'habiskan', alasan: 'Uji peringatan' });
  assert.equal((await habis).stok, 0);
});
