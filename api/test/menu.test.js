/**
 * Tes menu (kontrak API kelompok E): GET /public/menu, GET /menu, PATCH ketersediaan menu dan varian.
 *
 * Yang diuji:
 *   - pelanggan hanya melihat menu dan varian aktif; menu habis tetap tampil dengan bisa_dipesan: false
 *   - bisa_dipesan dan harga_mulai, urutan kategori, andalan di atas, filter kategori/cari/tag
 *   - staf mendapat aktif + kelas_masak dan bisa melihat semua menu (?aktif=semua)
 *   - ubah ketersediaan: hak akses, 404, 409 menu tidak dijual, event menu:ketersediaan ke pelanggan dan waiters
 *
 * Data uji: menu berawalan "Uji MN" dan akun mn_*, dihapus di akhir. Menu lain di database laptopmu tidak diubah.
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
const { initRealtime } = await import('../src/realtime/socket.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const tiket = {};
const id = {}; // nama pendek -> { menu, varian: { nama: id } }
let server;
let realtime;
let alamat;
const semuaSoket = [];

/** Menu uji. Nama diberi awalan "Uji MN" saat disimpan */
const MENU_UJI = [
  {
    kunci: 'andalan',
    nama: 'Uji MN Bakakak',
    kategori: 'makanan',
    andalan: true,
    tag: ['ayam', 'bakar'],
    deskripsi: 'Ayam kampung bakar',
    varian: [
      { nama: 'Sedang', harga: 30000 },
      { nama: 'Besar', harga: 40000, tersedia: false },
    ],
  },
  { kunci: 'habis', nama: 'Uji MN Belut', kategori: 'makanan', tersedia: false, tag: ['belut', 'pedas'], varian: [{ nama: 'Reguler', harga: 20000 }] },
  { kunci: 'tidakDijual', nama: 'Uji MN Lama', kategori: 'makanan', aktif: false, tag: ['ayam'], varian: [{ nama: 'Reguler', harga: 15000 }] },
  {
    kunci: 'varianNonaktif',
    nama: 'Uji MN Teh',
    kategori: 'minuman',
    tag: ['teh'],
    varian: [
      { nama: 'Es', harga: 6000 },
      { nama: 'Jumbo', harga: 9000, aktif: false },
    ],
  },
  {
    kunci: 'semuaVarianHabis',
    nama: 'Uji MN Nila 100% Segar',
    kategori: 'makanan',
    tag: ['ikan'],
    varian: [
      { nama: 'Sedang', harga: 50000, tersedia: false },
      { nama: 'Besar', harga: 85000, tersedia: false },
    ],
  },
];

const hapusDataUji = async () => {
  const idMenu = db('menu_items').where('nama', 'like', 'Uji MN%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji MN%').del();
  await db('users').where('username', 'like', 'mn\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `MN ${peran}`, username: `mn_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

  for (const { kunci, varian, ...menu } of MENU_UJI) {
    const [baris] = await db('menu_items').insert({ kelas_masak: 'normal', ...menu }).returning('id');
    const simpan = await db('menu_variants')
      .insert(varian.map((v) => ({ menu_item_id: baris.id, ...v })))
      .returning(['id', 'nama']);
    id[kunci] = { menu: baris.id, varian: Object.fromEntries(simpan.map((v) => [v.nama, v.id])) };
  }

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await hapusDataUji();
  await db.destroy();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});

/** Semua menu uji dari jawaban, sebagai peta nama -> item (dengan kategori asal) */
const menuUji = (data) => {
  const peta = {};
  for (const k of data.kategori) {
    for (const item of k.items) if (item.nama.startsWith('Uji MN')) peta[item.nama] = { ...item, _kategori: k.kategori };
  }
  return peta;
};

const ambilPublik = async (query = '') => {
  const res = await request(app).get(`/api/v1/public/menu${query}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
};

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

// ------------------------------------------------------------------ GET /public/menu

test('menu pelanggan: hanya yang aktif, habis tetap tampil, bisa_dipesan dan harga_mulai', async () => {
  const data = await ambilPublik();
  assert.ok(!Number.isNaN(Date.parse(data.diperbarui)));
  const urutan = data.kategori.map((k) => k.kategori);
  const URUTAN_KONTRAK = ['makanan', 'sambel', 'cemilan', 'aneka_gorengan', 'minuman'];
  assert.deepEqual(urutan, URUTAN_KONTRAK.filter((k) => urutan.includes(k)), 'urutan kategori tetap');
  assert.equal(data.kategori.find((k) => k.kategori === 'makanan').label, 'Makanan');

  const menu = menuUji(data);
  assert.equal(menu['Uji MN Lama'], undefined, 'menu yang tidak dijual tidak tampil');

  const bakakak = menu['Uji MN Bakakak'];
  assert.deepEqual(Object.keys(bakakak).filter((k) => k !== '_kategori').sort(), [
    'andalan',
    'bisa_dipesan',
    'deskripsi',
    'foto_url',
    'harga_mulai',
    'id',
    'nama',
    'rating',
    'satuan',
    'tag',
    'terlaris',
    'tersedia',
    'varian',
  ]);
  assert.equal(typeof bakakak.terlaris, 'boolean');
  assert.equal(bakakak.bisa_dipesan, true, 'satu ukuran habis, ukuran lain masih bisa');
  assert.equal(bakakak.harga_mulai, 30000);
  assert.deepEqual(bakakak.varian, [
    { id: id.andalan.varian.Sedang, nama: 'Sedang', harga: 30000, tersedia: true, bisa_dipesan: true },
    { id: id.andalan.varian.Besar, nama: 'Besar', harga: 40000, tersedia: false, bisa_dipesan: false },
  ]);

  const belut = menu['Uji MN Belut'];
  assert.equal(belut.tersedia, false);
  assert.equal(belut.bisa_dipesan, false);
  assert.equal(belut.varian[0].bisa_dipesan, false, 'menu habis -> semua variannya tidak bisa dipesan');

  assert.equal(menu['Uji MN Nila 100% Segar'].bisa_dipesan, false, 'semua varian habis');
  assert.deepEqual(
    menu['Uji MN Teh'].varian.map((v) => v.nama),
    ['Es'],
    'varian tidak aktif tidak tampil',
  );
  assert.equal(menu['Uji MN Teh']._kategori, 'minuman');
});

test('menu pelanggan: menu andalan di atas kategorinya', async () => {
  const makanan = (await ambilPublik('?kategori=makanan')).kategori;
  assert.equal(makanan.length, 1);
  const items = makanan[0].items;
  const terakhirAndalan = items.findLastIndex((m) => m.andalan);
  const pertamaBiasa = items.findIndex((m) => !m.andalan);
  assert.ok(pertamaBiasa === -1 || terakhirAndalan < pertamaBiasa);
});

test('menu pelanggan: filter kategori, cari, dan tag', async () => {
  assert.deepEqual(Object.keys(menuUji(await ambilPublik('?kategori=minuman'))), ['Uji MN Teh']);
  assert.deepEqual(Object.keys(menuUji(await ambilPublik('?cari=uji mn bela'))), [], 'cari per kata utuh dari awal');
  assert.deepEqual(Object.keys(menuUji(await ambilPublik('?cari=UJI MN BEL'))), ['Uji MN Belut'], 'tidak peka huruf besar');
  assert.deepEqual(Object.keys(menuUji(await ambilPublik('?cari=kampung'))), ['Uji MN Bakakak'], 'cari di deskripsi');
  assert.deepEqual(Object.keys(menuUji(await ambilPublik(`?cari=${encodeURIComponent('100%')}`))), ['Uji MN Nila 100% Segar'], '% dicari apa adanya');
  assert.deepEqual(Object.keys(menuUji(await ambilPublik('?tag=pedas'))), ['Uji MN Belut']);

  for (const query of ['?kategori=lauk', '?tag=Pedas!', `?cari=${'a'.repeat(51)}`]) {
    const res = await request(app).get(`/api/v1/public/menu${query}`);
    assert.equal(res.status, 400, query);
  }
});

// ------------------------------------------------------------------ GET /menu

test('menu staf: tambah aktif dan kelas_masak, ?aktif=semua menampilkan yang tidak dijual', async () => {
  assert.equal((await request(app).get('/api/v1/menu')).status, 401);
  for (const peran of PERAN) assert.equal((await sebagai(peran).get('/menu')).status, 200, peran);

  const biasa = menuUji((await sebagai('dapur').get('/menu')).body.data);
  assert.equal(biasa['Uji MN Lama'], undefined);
  assert.equal(biasa['Uji MN Bakakak'].aktif, true);
  assert.equal(biasa['Uji MN Bakakak'].kelas_masak, 'normal');
  assert.equal(biasa['Uji MN Bakakak'].varian[0].aktif, true);

  const semua = menuUji((await sebagai('manager').get('/menu?aktif=semua')).body.data);
  assert.equal(semua['Uji MN Lama'].aktif, false);
  assert.equal(semua['Uji MN Lama'].bisa_dipesan, false);
  assert.deepEqual(
    semua['Uji MN Teh'].varian.map((v) => [v.nama, v.aktif]),
    [
      ['Es', true],
      ['Jumbo', false],
    ],
  );
  assert.equal(semua['Uji MN Teh'].harga_mulai, 6000, 'harga mulai hanya dari varian aktif');
  // Pelanggan yang mencoba ?aktif=semua: parameter diabaikan (validator membuang field asing), tetap hanya yang aktif
  assert.equal(menuUji(await ambilPublik('?aktif=semua'))['Uji MN Lama'], undefined, 'pelanggan tidak bisa');
});

// ------------------------------------------------------------------ PATCH ketersediaan

test('ketersediaan menu: hak akses, 404, 409 tidak dijual, dan validasi', async () => {
  const url = `/menu/${id.habis.menu}/availability`;
  assert.equal((await request(app).patch(`/api/v1${url}`).send({ tersedia: true })).status, 401);
  for (const peran of ['penerima_tamu', 'kasir']) {
    assert.equal((await sebagai(peran).patch(url, { tersedia: true })).status, 403, peran);
  }
  assert.equal((await sebagai('dapur').patch(url, {})).status, 400);
  assert.equal((await sebagai('dapur').patch(url, { tersedia: 'mungkin' })).status, 400);
  assert.equal((await sebagai('dapur').patch('/menu/999999999/availability', { tersedia: true })).status, 404);
  assert.equal((await sebagai('dapur').patch('/menu-variants/999999999/availability', { tersedia: true })).status, 404);

  const lama = await sebagai('manager').patch(`/menu/${id.tidakDijual.menu}/availability`, { tersedia: false });
  assert.equal(lama.status, 409);
  assert.equal(lama.body.message, 'Menu ini sudah tidak dijual');
  const jumbo = await sebagai('dapur').patch(`/menu-variants/${id.varianNonaktif.varian.Jumbo}/availability`, { tersedia: true });
  assert.equal(jumbo.status, 409, 'varian yang tidak dijual');
});

test('ketersediaan menu: menu habis lalu ada lagi, langsung terlihat pelanggan dan waiters', async () => {
  const pelanggan = await hp({});
  await new Promise((selesai) => pelanggan.emit('join', { tipe: 'menu' }, selesai));
  const waiters = await hp({ token: tiket.waiters });

  const kabarPelanggan = tungguEvent(pelanggan, 'menu:ketersediaan', (isi) => isi.menu_item_id === id.andalan.menu);
  const kabarWaiters = tungguEvent(waiters, 'menu:ketersediaan', (isi) => isi.menu_item_id === id.andalan.menu);
  const res = await sebagai('dapur').patch(`/menu/${id.andalan.menu}/availability`, { tersedia: false });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { id: id.andalan.menu, nama: 'Uji MN Bakakak', tersedia: false });

  const isi = await kabarPelanggan;
  assert.deepEqual(isi, {
    menu_item_id: id.andalan.menu,
    tersedia: false,
    bisa_dipesan: false,
    varian: [
      { id: id.andalan.varian.Sedang, tersedia: true, bisa_dipesan: false },
      { id: id.andalan.varian.Besar, tersedia: false, bisa_dipesan: false },
    ],
  });
  await kabarWaiters;
  assert.equal(menuUji(await ambilPublik())['Uji MN Bakakak'].bisa_dipesan, false);

  assert.equal((await sebagai('waiters').patch(`/menu/${id.andalan.menu}/availability`, { tersedia: true })).status, 200);
  assert.equal(menuUji(await ambilPublik())['Uji MN Bakakak'].bisa_dipesan, true);
});

test('ketersediaan varian: satu ukuran habis tidak menghabiskan menunya', async () => {
  const kabar = tungguEvent(await hp({ token: tiket.dapur }), 'menu:ketersediaan', (isi) => isi.menu_item_id === id.andalan.menu);
  const res = await sebagai('dapur').patch(`/menu-variants/${id.andalan.varian.Sedang}/availability`, { tersedia: false });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { id: id.andalan.varian.Sedang, menu: 'Uji MN Bakakak', nama: 'Sedang', tersedia: false });

  const isi = await kabar;
  assert.equal(isi.bisa_dipesan, false, 'Sedang dan Besar sama-sama habis');
  assert.equal(menuUji(await ambilPublik())['Uji MN Bakakak'].tersedia, true, 'menunya sendiri tetap tersedia');

  await sebagai('dapur').patch(`/menu-variants/${id.andalan.varian.Besar}/availability`, { tersedia: true });
  const bakakak = menuUji(await ambilPublik())['Uji MN Bakakak'];
  assert.equal(bakakak.bisa_dipesan, true);
  assert.deepEqual(
    bakakak.varian.map((v) => [v.nama, v.bisa_dipesan]),
    [
      ['Sedang', false],
      ['Besar', true],
    ],
  );
});
