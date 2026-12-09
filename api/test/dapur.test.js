/**
 * Tes Kitchen Display dan status pesanan (kontrak API kelompok G):
 *   GET /kitchen/orders, PATCH /orders/:id/status, PATCH /orders/:id/cancel, PATCH /orders/:id/items/:itemId/cancel
 *
 * Yang diuji:
 *   - hak akses: hanya dapur/manager membaca KDS; perpindahan status sesuai peran (dapur masak, waiters sajikan)
 *   - status hanya maju; waktu layanan terisi otomatis (termasuk langsung siap untuk menu cepat)
 *   - kartu KDS: kolom, urutan paling lama di atas, penanda terlambat, menu batal tetap tampil
 *   - batal pesanan / per menu: waiters, dapur, kasir sampai disajikan (1 Des), semua menu batal -> pesanan batal
 *     otomatis, tagihan yang belum dibayar dibuka ulang, tagihan yang sudah dibayar menolak
 *   - kabar real-time ke dapur, waiters (pesanan:siap), dan HP pelanggan (room kunjungan)
 *
 * Data uji: meja DP*, menu "Uji DP", akun dp_*, dihapus di akhir. Pesanan dibuat lewat QR meja (jalur asli).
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
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const tiket = {};
const meja = {};
const varian = {};
let server;
let realtime;
let alamat;
const semuaSoket = [];

const hapusKunjunganUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'DP%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('payments').whereIn('bill_id', db('bills').whereIn('dining_session_id', idKunjungan).select('id')).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'DP%').update({ gabung_dengan: null, status: 'kosong' });
};

const hapusDataUji = async () => {
  await hapusKunjunganUji();
  await db('tables').where('nomor', 'like', 'DP%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji DP%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji DP%').del();
  await db('users').where('username', 'like', 'dp\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `DP ${peran}`, username: `dp_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  const baris = await db('tables')
    .insert(['DP1', 'DP2'].map((nomor) => ({ nomor, area: 'saung', kapasitas: 6, qr_token: `dpqr${crypto.randomBytes(18).toString('base64url')}` })))
    .returning(['id', 'nomor', 'qr_token']);
  for (const m of baris) meja[m.nomor] = m;

  for (const [kunci, nama, harga] of [
    ['ayam', 'Uji DP Ayam', 30000],
    ['teh', 'Uji DP Teh', 6000],
  ]) {
    const [m] = await db('menu_items').insert({ nama, kategori: 'makanan', kelas_masak: 'normal' }).returning('id');
    [{ id: varian[kunci] }] = await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Reguler', harga }).returning('id');
  }

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await hapusKunjunganUji();
  resetBatasPermintaan();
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
const waiters = sebagai('waiters');

/** Buka meja lalu kirim pesanan lewat QR. Mengembalikan { kunjungan, pesanan } */
const pesanDiMeja = async (nomor, items = [{ menu_variant_id: varian.ayam, jumlah: 2 }, { menu_variant_id: varian.teh, jumlah: 2 }]) => {
  const buka = await sebagai('penerima_tamu').post('/sessions', { table_ids: [meja[nomor].id], jumlah_orang: 4 });
  assert.equal(buka.status, 201);
  return { kunjungan: buka.body.data, pesanan: await pesanLagi(nomor, items) };
};
const pesanLagi = async (nomor, items = [{ menu_variant_id: varian.ayam, jumlah: 1 }]) => {
  // HP tamu yang sudah memasukkan PIN meja membawa token kunjungan aktif meja itu
  const { token } = await db('dining_sessions').where({ table_id: meja[nomor].id, status: 'aktif' }).first('token');
  const res = await request(app)
    .post(`/api/v1/public/tables/${meja[nomor].qr_token}/orders`)
    .send({ items, catatan: 'Tanpa MSG', session_token: token });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};
const ubahStatus = (oleh, id, status) => oleh.patch(`/orders/${id}/status`, { status });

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

// ------------------------------------------------------------------ GET /kitchen/orders

test('KDS: hanya dapur dan manager', async () => {
  assert.equal((await request(app).get('/api/v1/kitchen/orders')).status, 401);
  for (const peran of ['penerima_tamu', 'waiters', 'kasir']) assert.equal((await sebagai(peran).get('/kitchen/orders')).status, 403, peran);
  for (const peran of ['dapur', 'manager']) assert.equal((await sebagai(peran).get('/kitchen/orders')).status, 200, peran);
});

test('KDS: tiga kolom, paling lama di atas, penanda terlambat, menu batal tetap tampil', async () => {
  const { pesanan: lama } = await pesanDiMeja('DP1');
  const { pesanan: baru } = await pesanDiMeja('DP2');
  await db('orders').where({ id: lama.id }).update({ waktu_masuk_dapur: db.raw("now() - interval '50 minutes'") });
  await dapur.patch(`/orders/${baru.id}/items/${baru.items[1].id}/cancel`, { alasan_batal: 'Habis' });

  const res = await dapur.get('/kitchen/orders');
  assert.equal(res.status, 200);
  const { diterima, dimasak, siap_saji: siap, batas_terlambat_menit: batas } = res.body.data;
  assert.ok(Number.isInteger(batas) && batas > 0);
  assert.deepEqual([dimasak, siap].map((k) => Array.isArray(k)), [true, true]);

  const uji = diterima.filter((k) => [lama.id, baru.id].includes(k.id));
  assert.deepEqual(
    uji.map((k) => k.id),
    [lama.id, baru.id],
    'yang paling lama masuk di atas',
  );
  const [kartuLama, kartuBaru] = uji;
  assert.deepEqual(Object.keys(kartuLama).sort(), [
    'catatan',
    'id',
    'items',
    'meja',
    'sumber',
    'terlambat',
    'umur_menit',
    'waktu_masuk_dapur',
  ]);
  assert.deepEqual(kartuLama.meja, ['DP1']);
  assert.equal(kartuLama.catatan, 'Tanpa MSG');
  assert.ok(kartuLama.umur_menit >= 50);
  assert.equal(kartuLama.terlambat, batas < 50, 'merah kalau lewat batas');
  assert.equal(kartuBaru.terlambat, false);
  assert.deepEqual(
    kartuBaru.items.map((i) => [i.nama_menu, i.dibatalkan]),
    [
      ['Uji DP Ayam', false],
      ['Uji DP Teh', true],
    ],
  );
  assert.equal('harga_satuan' in kartuBaru.items[0], false, 'tanpa harga');
});

// ------------------------------------------------------------------ PATCH /orders/:id/status

test('status pesanan: dapur memasak, waiters menyajikan, waktu layanan terisi, kabar ke semua pihak', async () => {
  const { kunjungan, pesanan } = await pesanDiMeja('DP1');
  const pelanggan = await hp({});
  await new Promise((selesai) => pelanggan.emit('join', { tipe: 'kunjungan', token: kunjungan.token }, selesai));
  const hpWaiters = await hp({ token: tiket.waiters });

  const kabarMasak = tungguEvent(pelanggan, 'pesanan:status', (isi) => isi.id === pesanan.id && isi.status === 'dimasak');
  const masak = await ubahStatus(dapur, pesanan.id, 'dimasak');
  assert.equal(masak.status, 200);
  assert.equal(masak.body.data.status, 'dimasak');
  assert.ok(masak.body.data.waktu_dimasak);
  assert.equal(masak.body.data.waktu_siap, null);
  assert.deepEqual((await kabarMasak).meja, ['DP1']);

  const kabarSiap = tungguEvent(hpWaiters, 'pesanan:siap', (isi) => isi.id === pesanan.id);
  assert.equal((await ubahStatus(dapur, pesanan.id, 'siap_saji')).body.data.status, 'siap_saji');
  const siap = await kabarSiap;
  assert.deepEqual(siap.meja, ['DP1']);
  assert.deepEqual(
    siap.items.map((i) => [i.nama_menu, i.jumlah]),
    [
      ['Uji DP Ayam', 2],
      ['Uji DP Teh', 2],
    ],
  );

  assert.equal((await ubahStatus(dapur, pesanan.id, 'disajikan')).status, 403, 'dapur tidak menyajikan');
  const saji = await ubahStatus(waiters, pesanan.id, 'disajikan');
  assert.equal(saji.status, 200);
  assert.ok(saji.body.data.waktu_disajikan);

  const tersimpan = await db('orders').where({ id: pesanan.id }).first();
  assert.ok(tersimpan.waktu_masuk_dapur <= tersimpan.waktu_dimasak);
  assert.ok(tersimpan.waktu_dimasak <= tersimpan.waktu_siap && tersimpan.waktu_siap <= tersimpan.waktu_disajikan);
  const halaman = (await request(app).get(`/api/v1/public/sessions/${kunjungan.token}`)).body.data;
  assert.equal(halaman.pesanan[0].status, 'disajikan');
  assert.equal(halaman.bisa_minta_tagihan, true);
});

test('status pesanan: hanya maju, peran salah 403, menu cepat langsung siap', async () => {
  const { pesanan } = await pesanDiMeja('DP1');
  assert.equal((await ubahStatus(waiters, pesanan.id, 'dimasak')).status, 403, 'waiters tidak memasak');
  assert.equal((await ubahStatus(sebagai('kasir'), pesanan.id, 'dimasak')).status, 403);
  const sajiDulu = await ubahStatus(waiters, pesanan.id, 'disajikan');
  assert.equal(sajiDulu.status, 409);
  assert.equal(sajiDulu.body.message, 'Status tidak bisa diubah dari diterima ke disajikan');

  const langsung = await ubahStatus(dapur, pesanan.id, 'siap_saji');
  assert.equal(langsung.status, 200);
  assert.ok(langsung.body.data.waktu_dimasak && langsung.body.data.waktu_siap, 'dua waktu sekaligus');
  const mundur = await ubahStatus(sebagai('manager'), pesanan.id, 'dimasak');
  assert.equal(mundur.status, 409, 'tidak bisa mundur, manager sekalipun');
  assert.equal((await ubahStatus(dapur, pesanan.id, 'diterima')).status, 400, 'diterima bukan tujuan yang sah');
  assert.equal((await ubahStatus(dapur, 999999999, 'dimasak')).status, 404);
});

// ------------------------------------------------------------------ batal pesanan

test('batal pesanan: waiters, dapur, kasir boleh sampai disajikan; penerima tamu tidak', async () => {
  const { kunjungan, pesanan: a } = await pesanDiMeja('DP1');
  const b = await pesanLagi('DP1');
  const c = await pesanLagi('DP1');
  const d = await pesanLagi('DP1');

  assert.equal((await waiters.patch(`/orders/${a.id}/cancel`, { alasan_batal: 'ok' })).status, 400, 'alasan minimal 3 huruf');
  const batalA = await waiters.patch(`/orders/${a.id}/cancel`, { alasan_batal: 'Pelanggan berubah pikiran' });
  assert.equal(batalA.status, 200);
  assert.equal(batalA.body.data.status, 'dibatalkan');
  assert.equal(batalA.body.data.alasan_batal, 'Pelanggan berubah pikiran');
  assert.equal((await db('orders').where({ id: a.id }).first('dibatalkan_peran')).dibatalkan_peran, 'waiters', 'peran pembatal tercatat');
  assert.equal((await waiters.patch(`/orders/${a.id}/cancel`, { alasan_batal: 'Lagi' })).body.message, 'Pesanan sudah dibatalkan');

  // Sudah dimasak: waiters tetap boleh (1 Des)
  await ubahStatus(dapur, b.id, 'dimasak');
  assert.equal((await waiters.patch(`/orders/${b.id}/cancel`, { alasan_batal: 'Salah meja' })).status, 200);

  // Sudah disajikan tetapi ternyata tidak sampai ke meja: kasir boleh menghapus
  await ubahStatus(dapur, c.id, 'siap_saji');
  await ubahStatus(waiters, c.id, 'disajikan');
  assert.equal((await sebagai('penerima_tamu').patch(`/orders/${c.id}/cancel`, { alasan_batal: 'Coba' })).status, 403);
  const olehKasir = await sebagai('kasir').patch(`/orders/${c.id}/cancel`, { alasan_batal: 'Tidak sampai ke meja' });
  assert.equal(olehKasir.status, 200, JSON.stringify(olehKasir.body));
  assert.equal((await db('orders').where({ id: c.id }).first('dibatalkan_peran')).dibatalkan_peran, 'kasir');

  const halaman = (await request(app).get(`/api/v1/public/sessions/${kunjungan.token}`)).body.data;
  assert.equal(halaman.total_sementara, 30000, 'hanya pesanan D yang dihitung');
  assert.ok(d.id);
});

test('batal pesanan setelah tagihan dibuat: belum dibayar -> tagihan dibuka ulang; sudah dibayar -> ditolak', async () => {
  const { kunjungan, pesanan } = await pesanDiMeja('DP1');
  const lain = await pesanLagi('DP1');
  const [tagihan] = await db('bills')
    .insert({ dining_session_id: kunjungan.id, nomor: 'INV-20261128-7001', total: 72000, metode_split: 'tidak_dibagi', jumlah_bagian: 1 })
    .returning('id');
  const [bagian] = await db('payments')
    .insert({ bill_id: tagihan.id, bagian_ke: 1, jumlah: 72000, kode_referensi: 'SIM-QR-DPUJI1' })
    .returning('id');

  // Belum ada yang dibayar: boleh, bagian yang menunggu dibatalkan supaya total dihitung ulang
  const res = await dapur.patch(`/orders/${pesanan.id}/cancel`, { alasan_batal: 'Habis' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await db('payments').where({ id: bagian.id }).first('status')).status, 'dibatalkan', 'tagihan dibuka ulang');

  // Sudah ada bagian yang dibayar: ditolak
  await db('payments').insert({
    bill_id: tagihan.id,
    bagian_ke: 1,
    jumlah: 72000,
    kode_referensi: 'SIM-QR-DPUJI2',
    status: 'berhasil',
    metode: 'qris_simulasi',
    lokasi: 'meja',
    waktu_bayar: db.fn.now(),
  });
  const ditolak = await dapur.patch(`/orders/${lain.id}/cancel`, { alasan_batal: 'Habis' });
  assert.equal(ditolak.status, 409);
  assert.equal(ditolak.body.message, 'Sebagian tagihan sudah dibayar, menu tidak bisa dihapus. Silakan hubungi kasir');
});

// ------------------------------------------------------------------ batal per menu

test('batal per menu: menu lain tetap dimasak, semua batal -> pesanan batal otomatis, kabar ke waiters dan pelanggan', async () => {
  const { kunjungan, pesanan } = await pesanDiMeja('DP1');
  const [ayam, teh] = pesanan.items;
  const pelanggan = await hp({});
  await new Promise((selesai) => pelanggan.emit('join', { tipe: 'kunjungan', token: kunjungan.token }, selesai));
  const hpWaiters = await hp({ token: tiket.waiters });

  const kabarWaiters = tungguEvent(hpWaiters, 'pesanan:item_batal', (isi) => isi.item.id === teh.id);
  const kabarPelanggan = tungguEvent(pelanggan, 'pesanan:item_batal', (isi) => isi.item.id === teh.id);
  const res = await dapur.patch(`/orders/${pesanan.id}/items/${teh.id}/cancel`, { alasan_batal: 'Habis' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, {
    item: { id: teh.id, nama_menu: 'Uji DP Teh', nama_varian: 'Reguler', jumlah: 2 },
    order_id: pesanan.id,
    meja: ['DP1'],
    alasan_batal: 'Habis',
    total_baru: 60000,
    status_pesanan: 'diterima',
  });
  assert.equal((await kabarWaiters).total_baru, 60000);
  await kabarPelanggan;
  assert.equal((await db('order_items').where({ id: teh.id }).first('dibatalkan_peran')).dibatalkan_peran, 'dapur', 'menu dihapus dapur');

  assert.equal((await dapur.patch(`/orders/${pesanan.id}/items/${teh.id}/cancel`, { alasan_batal: 'Habis' })).body.message, 'Menu ini sudah dibatalkan');
  const lain = await pesanLagi('DP1');
  const salahPesanan = await dapur.patch(`/orders/${pesanan.id}/items/${lain.items[0].id}/cancel`, { alasan_batal: 'Habis' });
  assert.equal(salahPesanan.status, 404);
  assert.equal(salahPesanan.body.message, 'Menu tidak ditemukan di pesanan ini');

  const kabarBatal = tungguEvent(pelanggan, 'pesanan:status', (isi) => isi.id === pesanan.id && isi.status === 'dibatalkan');
  const terakhir = await waiters.patch(`/orders/${pesanan.id}/items/${ayam.id}/cancel`, { alasan_batal: 'Pelanggan tidak jadi' });
  assert.equal(terakhir.status, 200);
  assert.equal(terakhir.body.data.status_pesanan, 'dibatalkan');
  assert.equal(terakhir.body.data.total_baru, 0);
  assert.equal((await kabarBatal).alasan_batal, 'Semua menu dibatalkan');
  assert.equal((await db('orders').where({ id: pesanan.id }).first('dibatalkan_peran')).dibatalkan_peran, 'waiters', 'yang membatalkan menu terakhir');

  const kds = (await dapur.get('/kitchen/orders')).body.data;
  assert.equal(kds.diterima.some((k) => k.id === pesanan.id), false, 'pesanan batal hilang dari KDS');
});

// ------------------------------------------------------------------ centang per menu (revisi 8 Des, no. 8-11)

const centang = (oleh, idPesanan, idItem, siap) =>
  oleh.patch(`/orders/${idPesanan}/items/${idItem}/ready`, siap === undefined ? {} : { siap });

test('centang per menu: dapur mencentang, pesanan mulai dimasak, waiters dan HP meja dapat kabar', async () => {
  const { kunjungan, pesanan } = await pesanDiMeja('DP1');
  const [ayam, teh] = pesanan.items;
  const pelanggan = await hp({});
  await new Promise((selesai) => pelanggan.emit('join', { tipe: 'kunjungan', token: kunjungan.token }, selesai));
  const hpWaiters = await hp({ token: tiket.waiters });

  const kabarWaiters = tungguEvent(hpWaiters, 'pesanan:item_siap', (isi) => isi.item_id === teh.id);
  const kabarMeja = tungguEvent(pelanggan, 'pesanan:item_siap', (isi) => isi.item_id === teh.id);
  const kabarMasak = tungguEvent(hpWaiters, 'pesanan:status', (isi) => isi.id === pesanan.id && isi.status === 'dimasak');
  const res = await centang(dapur, pesanan.id, teh.id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.siap, true);
  assert.equal(res.body.data.status_pesanan, 'dimasak', 'centang pertama = mulai dimasak');
  assert.ok(res.body.data.waktu_siap);
  assert.equal(typeof res.body.data.lama_siap_menit, 'number');
  const kabar = await kabarWaiters;
  assert.deepEqual([kabar.order_id, kabar.nama_menu, kabar.jumlah, kabar.siap], [pesanan.id, 'Uji DP Teh', 2, true]);
  assert.deepEqual(kabar.meja, ['DP1']);
  await kabarMeja;
  await kabarMasak;

  // KDS dan daftar waiters membawa centang per menu
  const kds = (await dapur.get('/kitchen/orders')).body.data;
  const kartu = kds.dimasak.find((k) => k.id === pesanan.id);
  assert.ok(kartu, 'pindah ke kolom dimasak');
  assert.ok(kartu.items.find((i) => i.id === teh.id).waktu_siap);
  assert.equal(kartu.items.find((i) => i.id === ayam.id).waktu_siap, null);
  const daftar = (await waiters.get(`/orders?dining_session_id=${kunjungan.id}`)).body.data.items[0];
  assert.ok(daftar.items.find((i) => i.id === teh.id).waktu_siap);
  assert.equal(daftar.items.find((i) => i.id === ayam.id).lama_siap_menit, null);
  assert.equal((await db('order_items').where({ id: teh.id }).first()).siap_oleh !== null, true);
});

test('centang per menu: salah centang bisa dibatalkan, peran lain 403, menu batal dan dobel ditolak', async () => {
  const { pesanan } = await pesanDiMeja('DP1');
  const [ayam, teh] = pesanan.items;
  assert.equal((await centang(waiters, pesanan.id, ayam.id)).status, 403, 'waiters hanya melihat');
  assert.equal((await centang(sebagai('kasir'), pesanan.id, ayam.id)).status, 403);
  assert.equal((await centang(sebagai('manager'), pesanan.id, ayam.id, true)).status, 200, 'manager boleh');
  assert.equal((await centang(dapur, pesanan.id, ayam.id)).status, 409, 'sudah dicentang');

  const lepas = await centang(dapur, pesanan.id, ayam.id, false);
  assert.equal(lepas.status, 200);
  assert.equal(lepas.body.data.siap, false);
  assert.equal(lepas.body.data.waktu_siap, null);
  assert.equal((await db('order_items').where({ id: ayam.id }).first()).siap_oleh, null);
  assert.equal((await centang(dapur, pesanan.id, ayam.id, false)).status, 409, 'belum dicentang');

  const batal = await waiters.patch(`/orders/${pesanan.id}/items/${teh.id}/cancel`, { alasan_batal: 'Tamu tidak jadi' });
  assert.equal(batal.status, 200);
  const res = await centang(dapur, pesanan.id, teh.id);
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'Menu ini sudah dibatalkan');

  assert.equal((await centang(dapur, pesanan.id, 999999999)).status, 404);
  assert.equal((await centang(dapur, 999999999, ayam.id)).status, 404);
  assert.equal((await centang(dapur, pesanan.id, ayam.id, 'ya')).status, 400);
});

test('centang per menu: "Siap saji" seluruh pesanan tetap ada dan mengisi menu yang belum dicentang', async () => {
  const { pesanan } = await pesanDiMeja('DP1');
  const [ayam, teh] = pesanan.items;
  await db('orders').where({ id: pesanan.id }).update({ waktu_masuk_dapur: db.raw("now() - interval '12 minutes'") });
  assert.equal((await centang(dapur, pesanan.id, teh.id)).body.data.lama_siap_menit, 12);
  const tehSiap = (await db('order_items').where({ id: teh.id }).first()).waktu_siap;

  assert.equal((await ubahStatus(dapur, pesanan.id, 'siap_saji')).status, 200);
  const isi = await db('order_items').where({ order_id: pesanan.id }).orderBy('id');
  assert.ok(isi.find((i) => i.id === ayam.id).waktu_siap, 'menu yang belum dicentang ikut siap');
  assert.deepEqual(isi.find((i) => i.id === teh.id).waktu_siap, tehSiap, 'centang lama tidak tertimpa');

  const terkunci = await centang(dapur, pesanan.id, ayam.id, false);
  assert.equal(terkunci.status, 409);
  assert.equal(terkunci.body.message, 'Pesanan sudah siap saji, centang menu terkunci');
});
