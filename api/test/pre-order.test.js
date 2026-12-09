/**
 * Tes pre-order (kontrak API kelompok G):
 *   POST/DELETE /public/queue/:token/pre-order, GET /public/queue/:token (pre_order), POST /orders/:id/confirm
 *
 * Yang diuji:
 *   - pre-order hanya selama antre, kirim lagi mengganti isi, menu habis ditolak, belum tampil di dapur
 *   - antrean dilewati/dibatalkan (staf, pelanggan, pengecek) atau kunjungan selesai -> pre-order ikut batal
 *   - setelah duduk: dikirim ke dapur (ikut kunjungan, kabar pesanan:baru), ketersediaan dicek ulang
 *   - selama belum dikirim: tagihan ditahan, terlihat di GET /queue, GET /sessions/active, GET /orders
 *
 * Data uji: meja POU*, menu "Uji PO", nomor HP 62899933..., akun po_*; dihapus di akhir, pengaturan dikembalikan.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9'; // layanan AI "mati": estimasi antrean memakai cadangan

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');
const { PENGATURAN } = await import('../src/db/seeds/02_settings.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { lewatiAntreanKedaluwarsa } = await import('../src/services/antrean.service.js');

const app = createApp();
const tiket = {};
const meja = {}; // nomor -> id
const menu = {}; // kunci -> { id, varian: { nama: id } }
let simpananPengaturan = [];
let server;
let realtime;
let alamat;
const semuaSoket = [];

const PREFIX_HP = '62899933';
let urutHp = 0;
const hpBaru = () => {
  urutHp += 1;
  return `0899933${String(urutHp).padStart(6, '0')}`;
};

const MENU_UJI = [
  { kunci: 'ayam', nama: 'Uji PO Ayam', varian: [{ nama: 'Sedang', harga: 30000 }, { nama: 'Besar', harga: 45000 }] },
  { kunci: 'nasi', nama: 'Uji PO Nasi', varian: [{ nama: 'Reguler', harga: 7000 }] },
  { kunci: 'belut', nama: 'Uji PO Belut', tersedia: false, varian: [{ nama: 'Reguler', harga: 20000 }] },
];

const hapusDataUji = async () => {
  const idAntrean = db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).select('id');
  const idMeja = db('tables').where('nomor', 'like', 'POU%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('queue_entry_id', idAntrean).orWhereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('id', idPesanan).del();
  await db('payments').whereIn('bill_id', db('bills').whereIn('dining_session_id', idKunjungan).select('id')).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('tables').where('nomor', 'like', 'POU%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji PO%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji PO%').del();
  await db('users').where('username', 'like', 'po\\_%').del();
};

/** Meja uji kosong lagi (kunjungan dan pesanannya dihapus) supaya setiap tes mulai dari meja yang sama */
const kosongkanMeja = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'POU%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('id', idPesanan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'POU%').update({ status: 'kosong', gabung_dengan: null });
};

before(async () => {
  await hapusDataUji();
  simpananPengaturan = await db('settings').select('*');

  const akun = await db('users')
    .insert(
      ['penerima_tamu', 'waiters', 'dapur', 'kasir'].map((peran) => ({
        nama: `PO ${peran}`,
        username: `po_${peran}`,
        password_hash: 'x',
        peran,
      })),
    )
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  const baris = await db('tables')
    .insert(['POU1', 'POU2'].map((nomor, i) => ({ nomor, area: 'indoor', kapasitas: 4, qr_token: `poqrmejauji00000${i}` })))
    .returning(['id', 'nomor']);
  for (const m of baris) meja[m.nomor] = m.id;

  for (const { kunci, varian, ...m } of MENU_UJI) {
    const [b] = await db('menu_items').insert({ kategori: 'makanan', kelas_masak: 'normal', ...m }).returning('id');
    const v = await db('menu_variants')
      .insert(varian.map((x) => ({ menu_item_id: b.id, ...x })))
      .returning(['id', 'nama']);
    menu[kunci] = { id: b.id, varian: Object.fromEntries(v.map((x) => [x.nama, x.id])) };
  }

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await db('settings').del();
  await db('settings').insert(
    PENGATURAN.map((p) => ({
      ...p,
      nilai: JSON.stringify({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '23:59' }[p.kunci] ?? p.nilai),
    })),
  );
  resetBatasPermintaan();
  await kosongkanMeja();
  await db('menu_variants').where({ id: menu.nasi.varian.Reguler }).update({ tersedia: true });
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await hapusDataUji();
  await db('settings').del();
  if (simpananPengaturan.length > 0) {
    await db('settings').insert(simpananPengaturan.map((b) => ({ ...b, nilai: JSON.stringify(b.nilai) })));
  }
  await db.destroy();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const penerima = sebagai('penerima_tamu');
const waiters = sebagai('waiters');

/** Antrean baru lewat penerima tamu: { id, token, nomor, ... } */
const antre = async (jumlahOrang = 2) => {
  const res = await penerima.post('/queue', { nama: 'Uji PO Tamu', no_hp: hpBaru(), jumlah_orang: jumlahOrang });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

const preOrder = (token, body) => request(app).post(`/api/v1/public/queue/${token}/pre-order`).send(body);
const hapusPreOrder = (token) => request(app).delete(`/api/v1/public/queue/${token}/pre-order`);
const lihatAntrean = async (token) => (await request(app).get(`/api/v1/public/queue/${token}`)).body.data;
// Staf mengirim pre-order atas permintaan tamu tanpa HP: wajib menyatakan tamu sudah setuju (revisi 7 Des)
const konfirmasi = (peran, id, body = { tamu_setuju: true }) => sebagai(peran).post(`/orders/${id}/confirm`, body);
/** Aksi pre-order dari HP tamu (token kunjungan dari PIN) */
const diMeja = (token, aksi, body = {}) => request(app).post(`/api/v1/public/sessions/${token}/pre-order/${aksi}`).send(body);
const halamanMeja = async (token) => (await request(app).get(`/api/v1/public/sessions/${token}`)).body.data;
const idAkun = async (peran) => (await db('users').where({ username: `po_${peran}` }).first('id')).id;

const ISI_STANDAR = {
  items: [
    { menu_variant_id: () => menu.ayam.varian.Sedang, jumlah: 1, catatan: 'tidak pedas' },
    { menu_variant_id: () => menu.nasi.varian.Reguler, jumlah: 2 },
  ],
  catatan: 'Sambal dipisah',
};
/** Isi pre-order standar: ayam sedang x1 (30.000) + nasi x2 (14.000) = 44.000 */
const isiStandar = () => ({
  items: ISI_STANDAR.items.map(({ menu_variant_id: id, ...i }) => ({ menu_variant_id: id(), ...i })),
  catatan: ISI_STANDAR.catatan,
});

/** Antrean -> dipanggil -> duduk di meja uji. Mengembalikan jawaban POST /sessions */
const dudukkan = async (antrean, nomorMeja = 'POU1') => {
  assert.equal((await penerima.patch(`/queue/${antrean.id}/status`, { status: 'dipanggil' })).status, 200);
  const res = await penerima.post('/sessions', { table_ids: [meja[nomorMeja]], jumlah_orang: 2, queue_entry_id: antrean.id });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

const sambungStaf = (peran) =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, { auth: { token: tiket[peran] }, transports: ['websocket'], reconnection: false, forceNew: true });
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

const sambungPelanggan = () =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, { transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(socket);
    socket.once('connect', () => selesai(socket));
    socket.once('connect_error', gagal);
  });
const join = (socket, permintaan) => new Promise((selesai) => socket.emit('join', permintaan, selesai));
const jeda = (ms) => new Promise((selesai) => setTimeout(selesai, ms));

// ===== Simpan, ganti, hapus =====

test('pre-order: 201, menempel ke antrean tanpa kunjungan, belum masuk dapur, tampil di halaman antrean dan GET /queue', async () => {
  const a = await antre();
  const res = await preOrder(a.token, isiStandar());

  assert.equal(res.status, 201);
  const d = res.body.data;
  assert.equal(d.status, 'pre_order');
  assert.equal(d.catatan, 'Sambal dipisah');
  assert.equal(d.total, 44000);
  assert.deepEqual(
    d.items.map((i) => [i.nama_menu, i.nama_varian, i.harga_satuan, i.jumlah, i.subtotal, i.catatan]),
    [
      ['Uji PO Ayam', 'Sedang', 30000, 1, 30000, 'tidak pedas'],
      ['Uji PO Nasi', 'Reguler', 7000, 2, 14000, null],
    ],
  );

  const baris = await db('orders').where({ id: d.id }).first();
  assert.equal(baris.sumber, 'pre_order');
  assert.equal(baris.queue_entry_id, a.id);
  assert.equal(baris.dining_session_id, null);
  assert.equal(baris.waktu_masuk_dapur, null);

  const halaman = await lihatAntrean(a.token);
  assert.equal(halaman.bisa_pre_order, true);
  assert.equal(halaman.pre_order.id, d.id);
  assert.equal(halaman.pre_order.total, 44000);

  const dapur = (await sebagai('dapur').get('/kitchen/orders')).body.data;
  assert.ok(![...dapur.diterima, ...dapur.dimasak, ...dapur.siap_saji].some((k) => k.id === d.id), 'belum tampil di dapur');

  const daftar = (await penerima.get('/queue')).body.data.items;
  assert.deepEqual(daftar.find((i) => i.id === a.id).pre_order, { id: d.id, jumlah_item: 3, total: 44000 });
});

test('pre-order: kirim lagi mengganti isi pesanan yang sama (200), isi lama hilang', async () => {
  const a = await antre();
  const pertama = (await preOrder(a.token, isiStandar())).body.data;

  const res = await preOrder(a.token, { items: [{ menu_variant_id: menu.ayam.varian.Besar, jumlah: 2 }] });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.id, pertama.id, 'pesanan yang sama, bukan pesanan baru');
  assert.equal(res.body.data.total, 90000);
  assert.equal(res.body.data.catatan, null);
  assert.equal(res.body.data.items.length, 1);

  assert.equal((await db('order_items').where({ order_id: pertama.id })).length, 1);
  const semua = await db('orders').where({ queue_entry_id: a.id });
  assert.equal(semua.length, 1, 'tidak menumpuk pesanan batal');
});

test('pre-order: validasi, menu habis, dan token salah', async () => {
  const a = await antre();

  assert.equal((await preOrder(a.token, { items: [] })).status, 400);
  const tidakAda = await preOrder(a.token, { items: [{ menu_variant_id: 999999999, jumlah: 1 }] });
  assert.equal(tidakAda.status, 400);
  assert.equal(tidakAda.body.errors[0].field, 'items[0].menu_variant_id');

  const habis = await preOrder(a.token, {
    items: [
      { menu_variant_id: menu.nasi.varian.Reguler, jumlah: 1 },
      { menu_variant_id: menu.belut.varian.Reguler, jumlah: 1 },
    ],
  });
  assert.equal(habis.status, 409);
  assert.equal(habis.body.message, 'Beberapa menu sedang habis');
  assert.deepEqual(habis.body.errors, [{ field: 'items[1]', message: 'Uji PO Belut sedang habis' }]);
  assert.equal((await db('orders').where({ queue_entry_id: a.id })).length, 0, 'tidak ada yang tersimpan');

  const salah = await preOrder('tokenyangtidakadasamasekali', isiStandar());
  assert.equal(salah.status, 404);
  assert.equal(salah.body.message, 'Antrean tidak ditemukan');
});

test('DELETE pre-order: dibatalkan pelanggan; tanpa pre-order 404', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;

  const res = await hapusPreOrder(a.token);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { id, status: 'dibatalkan' });
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.alasan_batal, 'Dibatalkan pelanggan');
  assert.equal(baris.dibatalkan_peran, 'pelanggan');
  assert.ok(baris.waktu_batal);
  assert.equal((await lihatAntrean(a.token)).pre_order, null);

  const lagi = await hapusPreOrder(a.token);
  assert.equal(lagi.status, 404);
  assert.equal(lagi.body.message, 'Belum ada pre-order');

  // Setelah dihapus boleh pre-order lagi (pesanan baru)
  assert.equal((await preOrder(a.token, isiStandar())).status, 201);
});

test('pre-order: simpan, ganti, dan hapus dikabarkan ke penerima tamu; pelanggan tidak dikirimi antrean:status', async () => {
  const a = await antre();
  const penerimaTamu = await sambungStaf('penerima_tamu');
  const hpTamu = await sambungPelanggan();
  await jeda(500); // kabar pendaftaran (posisi dan estimasi semua yang menunggu) selesai terkirim dulu
  assert.deepEqual(await join(hpTamu, { tipe: 'antrean', token: a.token }), { ok: true });
  const statusPelanggan = [];
  hpTamu.on('antrean:status', (isi) => statusPelanggan.push(isi));
  const kabarUntuk = (aksi) => tungguEvent(penerimaTamu, 'antrean:berubah', (isi) => isi.aksi === aksi && isi.antrean.id === a.id);

  const simpan = kabarUntuk('pre_order');
  assert.equal((await preOrder(a.token, isiStandar())).status, 201);
  const isi = await simpan;
  assert.equal(isi.antrean.nomor, a.nomor);
  assert.equal(isi.antrean.status, 'menunggu');
  assert.equal('token' in isi.antrean, false, 'token pelanggan tidak dikirim ke staf');
  assert.ok(isi.urutan.some((u) => u.id === a.id), 'posisi semua yang menunggu tetap ikut');

  const ganti = kabarUntuk('pre_order');
  assert.equal((await preOrder(a.token, { items: [{ menu_variant_id: menu.nasi.varian.Reguler, jumlah: 1 }] })).status, 200);
  await ganti;

  const hapus = kabarUntuk('pre_order_batal');
  assert.equal((await hapusPreOrder(a.token)).status, 200);
  await hapus;

  await jeda(300);
  assert.deepEqual(statusPelanggan, [], 'posisi tidak berubah, jadi estimasi pelanggan tidak dihitung ulang');
});

// ===== Ikut batal =====

test('batal antre (pelanggan) -> pre-order ikut batal; setelah itu tidak bisa pre-order lagi', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;

  assert.equal((await request(app).patch(`/api/v1/public/queue/${a.token}/cancel`)).status, 200);
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.status, 'dibatalkan');
  assert.equal(baris.alasan_batal, 'Antrean dibatalkan');
  assert.equal(baris.dibatalkan_peran, 'sistem', 'pre-order ikut batal otomatis');

  const halaman = await lihatAntrean(a.token);
  assert.equal(halaman.bisa_pre_order, false);
  assert.equal(halaman.pre_order, null);

  const lagi = await preOrder(a.token, isiStandar());
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Pre-order hanya bisa selama masih menunggu giliran');
});

test('antrean dilewati atau dibatalkan staf, juga lewat pengecek berkala -> pre-order ikut batal', async () => {
  const dilewati = await antre();
  const dibatalkan = await antre();
  const telat = await antre();
  const id = {};
  for (const [nama, a] of Object.entries({ dilewati, dibatalkan, telat })) {
    id[nama] = (await preOrder(a.token, isiStandar())).body.data.id;
  }

  await penerima.patch(`/queue/${dilewati.id}/status`, { status: 'dipanggil' });
  assert.equal((await penerima.patch(`/queue/${dilewati.id}/status`, { status: 'dilewati' })).status, 200);
  assert.equal((await penerima.patch(`/queue/${dibatalkan.id}/status`, { status: 'batal' })).status, 200);

  await penerima.patch(`/queue/${telat.id}/status`, { status: 'dipanggil' });
  await db('queue_entries').where({ id: telat.id }).update({ waktu_dipanggil: db.raw("now() - interval '10 minutes'") });
  await lewatiAntreanKedaluwarsa();
  assert.equal((await db('queue_entries').where({ id: telat.id }).first()).status, 'dilewati');

  const alasan = async (idPesanan) => {
    const b = await db('orders').where({ id: idPesanan }).first();
    return [b.status, b.alasan_batal];
  };
  assert.deepEqual(await alasan(id.dilewati), ['dibatalkan', 'Antrean dilewati']);
  assert.deepEqual(await alasan(id.dibatalkan), ['dibatalkan', 'Antrean dibatalkan']);
  assert.deepEqual(await alasan(id.telat), ['dibatalkan', 'Antrean dilewati']);
});

// ===== Kirim ke dapur =====

test('kirim ke dapur: sebelum duduk 409; selama belum dikirim tagihan ditahan dan staf melihatnya', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;

  const belum = await konfirmasi('waiters', id);
  assert.equal(belum.status, 409);
  assert.equal(belum.body.message, 'Pelanggan belum duduk');

  const kunjungan = await dudukkan(a);
  assert.deepEqual(kunjungan.pre_order, { id, jumlah_item: 3, total: 44000 }, 'jawaban duduk memberi tahu ada pre-order');

  const aktif = (await waiters.get('/sessions/active')).body.data.items.find((k) => k.id === kunjungan.id);
  assert.equal(aktif.pesanan_belum_disajikan, 1);
  assert.equal(aktif.pre_order_menunggu, true);

  const halamanMeja = (await request(app).get(`/api/v1/public/sessions/${kunjungan.token}`)).body.data;
  assert.equal(halamanMeja.pre_order_menunggu, true);
  assert.equal(halamanMeja.bisa_minta_tagihan, false);

  const tagihan = await waiters.post(`/sessions/${kunjungan.id}/bill`, { metode_split: 'tidak_dibagi' });
  assert.equal(tagihan.status, 409);
  assert.equal(tagihan.body.message, 'Masih ada pre-order yang belum dikirim ke dapur');

  const daftar = (await waiters.get('/orders?status=pre_order&limit=100')).body.data.items;
  const item = daftar.find((p) => p.id === id);
  assert.deepEqual(item.antrean, { id: a.id, nomor: a.nomor, nama: 'Uji PO Tamu', status: 'duduk', jumlah_orang: 2 });
  assert.deepEqual(item.meja, ['POU1'], 'meja diambil dari kunjungan antreannya');
  assert.equal(item.total, 44000);
});

test('kirim ke dapur: diterima, ikut kunjungan, tampil di dapur dan HP tamu, kabar pesanan:baru; tidak bisa dua kali', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  const kunjungan = await dudukkan(a);

  const dapur = await sambungStaf('dapur');
  const kabar = tungguEvent(dapur, 'pesanan:baru', (isi) => isi.id === id);

  const res = await konfirmasi('penerima_tamu', id);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'diterima');
  assert.equal(res.body.data.meja, 'POU1');
  assert.equal(res.body.data.total, 44000);
  assert.ok(res.body.data.waktu_masuk_dapur);

  const kartu = await kabar;
  assert.equal(kartu.sumber, 'pre_order');
  assert.deepEqual(kartu.meja, ['POU1']);
  assert.equal(kartu.items.length, 2);

  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.dining_session_id, kunjungan.id);
  assert.ok((await sebagai('dapur').get('/kitchen/orders')).body.data.diterima.some((k) => k.id === id));

  const halamanMeja = (await request(app).get(`/api/v1/public/sessions/${kunjungan.token}`)).body.data;
  assert.equal(halamanMeja.pre_order_menunggu, false);
  assert.deepEqual(halamanMeja.pesanan.map((p) => [p.id, p.status, p.sumber]), [[id, 'diterima', 'pre_order']]);
  assert.equal((await lihatAntrean(a.token)).pre_order.status, 'diterima');

  const lagi = await konfirmasi('waiters', id);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Pre-order sudah dikirim ke dapur');
});

test('kirim ke dapur: menu yang habis ditolak dengan id menunya; tamu mengganti isinya lalu terkirim', async () => {
  const a = await antre();
  const { id, items } = (await preOrder(a.token, isiStandar())).body.data;
  const kunjungan = await dudukkan(a, 'POU2');
  await db('menu_variants').where({ id: menu.nasi.varian.Reguler }).update({ tersedia: false });

  const habis = await konfirmasi('waiters', id);
  assert.equal(habis.status, 409);
  assert.equal(habis.body.message, 'Beberapa menu sedang habis');
  assert.deepEqual(habis.body.errors, [{ field: 'items[1]', message: 'Uji PO Nasi sedang habis', order_item_id: items[1].id }]);
  assert.equal((await db('orders').where({ id }).first()).status, 'pre_order', 'tetap menunggu');

  // Revisi 7 Des: staf tidak boleh mengubah isi pre-order; tamu yang mengubahnya dari HP
  const batal = await waiters.patch(`/orders/${id}/items/${items[1].id}/cancel`, { alasan_batal: 'Habis' });
  assert.equal(batal.status, 409);
  assert.equal(batal.body.message, 'Isi pre-order hanya bisa diubah tamu dari HP-nya');

  const res = await diMeja(kunjungan.token, 'send', { items: [{ menu_variant_id: menu.ayam.varian.Sedang, jumlah: 1 }] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.total, 30000, 'tanpa nasi yang habis');
});

test('kunjungan selesai sebelum pre-order dikirim -> pre-order batal', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  const kunjungan = await dudukkan(a);

  assert.equal((await penerima.patch(`/sessions/${kunjungan.id}/finish`)).status, 200);
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.status, 'dibatalkan');
  assert.equal(baris.alasan_batal, 'Kunjungan selesai sebelum pre-order dikirim ke dapur');
});

test('akses kirim ke dapur: tanpa login 401, dapur dan kasir 403; bukan pre-order 409; tidak ada 404', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;

  assert.equal((await request(app).post(`/api/v1/orders/${id}/confirm`)).status, 401);
  assert.equal((await konfirmasi('dapur', id)).status, 403);
  assert.equal((await konfirmasi('kasir', id)).status, 403);
  assert.equal((await konfirmasi('waiters', 999999999)).status, 404);

  // Pesanan biasa dari waiters
  const duduk = await penerima.post('/sessions', { table_ids: [meja.POU2], jumlah_orang: 2 });
  const biasa = await waiters.post('/orders', {
    dining_session_id: duduk.body.data.id,
    items: [{ menu_variant_id: menu.nasi.varian.Reguler, jumlah: 1 }],
  });
  const res = await konfirmasi('waiters', biasa.body.data.id);
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'Pesanan ini bukan pre-order');
});

// ===== Revisi 7 Des: keputusan pre-order di tangan tamu =====

test('di meja: tamu melihat pre-order-nya, lalu mengirim sendiri (tercatat tamu_sendiri); tidak bisa dua kali', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  const kunjungan = await dudukkan(a);

  const sebelum = await halamanMeja(kunjungan.token);
  assert.equal(sebelum.pre_order.id, id);
  assert.equal(sebelum.pre_order.total, 44000);
  assert.equal(sebelum.pre_order.items.length, 2);
  assert.equal(sebelum.pre_order.permintaan, null);
  assert.equal(sebelum.bisa_minta_tagihan, false, 'tagihan ditahan selama pre-order belum dikirim');

  const res = await diMeja(kunjungan.token, 'send');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'diterima');
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.dikirim_peran, 'pelanggan');
  assert.equal(baris.dikirim_oleh, null);
  assert.equal(baris.persetujuan, 'tamu_sendiri');
  assert.equal(baris.dining_session_id, kunjungan.id);

  const sesudah = await halamanMeja(kunjungan.token);
  assert.equal(sesudah.pre_order, null);
  assert.equal(sesudah.pre_order_menunggu, false);
  assert.equal((await diMeja(kunjungan.token, 'send')).status, 404);
});

test('di meja: tamu mengubah isi sebelum mengirim (tambah, ganti jumlah, catatan baru); menu habis -> 409', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  const kunjungan = await dudukkan(a);

  const habisDulu = await db('menu_variants').where({ id: menu.nasi.varian.Reguler }).update({ tersedia: false });
  assert.equal(habisDulu, 1);
  const tolak = await diMeja(kunjungan.token, 'send', { items: [{ menu_variant_id: menu.nasi.varian.Reguler, jumlah: 1 }] });
  assert.equal(tolak.status, 409);
  assert.equal((await db('orders').where({ id }).first()).status, 'pre_order', 'gagal = tidak ada yang berubah');
  await db('menu_variants').where({ id: menu.nasi.varian.Reguler }).update({ tersedia: true });

  const res = await diMeja(kunjungan.token, 'send', {
    items: [
      { menu_variant_id: menu.ayam.varian.Sedang, jumlah: 2 },
      { menu_variant_id: menu.nasi.varian.Reguler, jumlah: 3, catatan: 'nasinya hangat' },
    ],
    catatan: 'Tambah nasi',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.total, 2 * 30000 + 3 * 7000);
  const isi = await db('order_items').where({ order_id: id }).orderBy('id');
  assert.deepEqual(isi.map((i) => i.jumlah), [2, 3]);
  assert.equal((await db('orders').where({ id }).first()).catatan, 'Tambah nasi');
});

test('di meja: tamu membatalkan pre-order sendiri; tagihan tidak tertahan lagi', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  const kunjungan = await dudukkan(a);

  const res = await diMeja(kunjungan.token, 'cancel');
  assert.equal(res.status, 200);
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.status, 'dibatalkan');
  assert.equal(baris.dibatalkan_peran, 'pelanggan');
  assert.equal(baris.persetujuan, 'tamu_sendiri');
  assert.equal((await halamanMeja(kunjungan.token)).pre_order_menunggu, false);
  assert.equal((await diMeja(kunjungan.token, 'cancel')).status, 404);
});

test('staf tanpa HP tamu: kirim dan batal wajib tamu_setuju (tercatat konfirmasi_staf + nama waiters)', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  await dudukkan(a);

  const tanpa = await konfirmasi('waiters', id, {});
  assert.equal(tanpa.status, 400);
  assert.equal(tanpa.body.errors[0].message, 'Pastikan tamu sudah setuju');
  assert.equal((await konfirmasi('waiters', id, { tamu_setuju: false })).status, 400);

  assert.equal((await konfirmasi('waiters', id)).status, 200);
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.dikirim_peran, 'waiters');
  assert.equal(baris.dikirim_oleh, await idAkun('waiters'));
  assert.equal(baris.persetujuan, 'konfirmasi_staf');

  // Batal pre-order lain: tanpa persetujuan tamu ditolak
  const b = await antre();
  const po2 = (await preOrder(b.token, isiStandar())).body.data;
  await dudukkan(b, 'POU2');
  const tolak = await waiters.patch(`/orders/${po2.id}/cancel`, { alasan_batal: 'Tamu tidak jadi' });
  assert.equal(tolak.status, 409);
  assert.equal(tolak.body.message, 'Pembatalan pre-order butuh persetujuan tamu');
  const batal = await waiters.patch(`/orders/${po2.id}/cancel`, { alasan_batal: 'Tamu tidak jadi', tamu_setuju: true });
  assert.equal(batal.status, 200);
  const b2 = await db('orders').where({ id: po2.id }).first();
  assert.equal(b2.status, 'dibatalkan');
  assert.equal(b2.persetujuan, 'konfirmasi_staf');
  assert.equal(b2.dibatalkan_oleh, await idAkun('waiters'));
});

test('lewat HP tamu: waiters minta kirim -> HP tamu dikabari -> Setuju -> terkirim atas nama waiters (hp_tamu)', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  const kunjungan = await dudukkan(a);

  const hp = await sambungPelanggan();
  assert.deepEqual(await join(hp, { tipe: 'kunjungan', token: kunjungan.token }), { ok: true });
  const kabar = tungguEvent(hp, 'pre_order:berubah', (isi) => isi.id === id && isi.aksi === 'diminta');

  const minta = await waiters.post(`/orders/${id}/request-approval`, { aksi: 'kirim' });
  assert.equal(minta.status, 200, JSON.stringify(minta.body));
  const isi = await kabar;
  assert.equal(isi.permintaan.aksi, 'kirim');
  assert.equal(isi.permintaan.nama_staf, 'PO waiters');
  assert.equal((await halamanMeja(kunjungan.token)).pre_order.permintaan.aksi, 'kirim');
  // Belum dikirim sebelum tamu setuju
  assert.equal((await db('orders').where({ id }).first()).status, 'pre_order');

  const setuju = await diMeja(kunjungan.token, 'respond', { setuju: true });
  assert.equal(setuju.status, 200, JSON.stringify(setuju.body));
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.status, 'diterima');
  assert.equal(baris.persetujuan, 'hp_tamu');
  assert.equal(baris.dikirim_oleh, await idAkun('waiters'));
  assert.equal(baris.permintaan, null, 'permintaan selesai');
});

test('lewat HP tamu: minta batal butuh alasan; tamu menolak -> tetap menunggu dan waiters dikabari', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  // Belum duduk: belum ada HP meja yang bisa menyetujui
  assert.equal((await waiters.post(`/orders/${id}/request-approval`, { aksi: 'kirim' })).status, 409);
  const kunjungan = await dudukkan(a);

  assert.equal((await waiters.post(`/orders/${id}/request-approval`, { aksi: 'batal' })).status, 400, 'alasan wajib');
  assert.equal((await waiters.post(`/orders/${id}/request-approval`, { aksi: 'kirim', alasan: 'x y z' })).status, 400);

  const tabletWaiters = await sambungStaf('waiters');
  const kabarTolak = tungguEvent(tabletWaiters, 'pre_order:berubah', (isi) => isi.id === id && isi.aksi === 'ditolak');
  assert.equal((await waiters.post(`/orders/${id}/request-approval`, { aksi: 'batal', alasan: 'Tamu bilang tidak jadi' })).status, 200);

  const tolak = await diMeja(kunjungan.token, 'respond', { setuju: false });
  assert.equal(tolak.status, 200);
  assert.equal(tolak.body.data.disetujui, false);
  await kabarTolak;
  const baris = await db('orders').where({ id }).first();
  assert.equal(baris.status, 'pre_order', 'tamu menolak: pre-order tetap ada');
  assert.equal(baris.permintaan, null);

  const lagi = await diMeja(kunjungan.token, 'respond', { setuju: true });
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Tidak ada permintaan dari pelayan');
});

test('akses: minta persetujuan hanya penerima tamu, waiters, manager; token meja palsu 404', async () => {
  const a = await antre();
  const { id } = (await preOrder(a.token, isiStandar())).body.data;
  await dudukkan(a);

  assert.equal((await request(app).post(`/api/v1/orders/${id}/request-approval`).send({ aksi: 'kirim' })).status, 401);
  assert.equal((await sebagai('dapur').post(`/orders/${id}/request-approval`, { aksi: 'kirim' })).status, 403);
  assert.equal((await sebagai('kasir').post(`/orders/${id}/request-approval`, { aksi: 'kirim' })).status, 403);
  assert.equal((await penerima.post(`/orders/${id}/request-approval`, { aksi: 'kirim' })).status, 200);
  assert.equal((await diMeja('tokenPalsuYangTidakAdaSamaSekali12', 'send')).status, 404);
  assert.equal((await diMeja('tokenPalsuYangTidakAdaSamaSekali12', 'respond', { setuju: 'iya' })).status, 400);
});

test('batas: lebih dari 10 kali mengubah pre-order dalam 10 menit -> 429', async () => {
  const a = await antre();
  for (let i = 0; i < 10; i += 1) assert.ok([200, 201].includes((await preOrder(a.token, isiStandar())).status));
  const res = await preOrder(a.token, isiStandar());
  assert.equal(res.status, 429);
  assert.equal(res.body.message, 'Terlalu sering mengubah pre-order, tunggu sebentar');
});
