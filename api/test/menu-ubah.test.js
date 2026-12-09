/**
 * Tes ubah menu oleh manager (kontrak API kelompok E): PATCH /menu/:id dan PATCH /menu-variants/:id.
 *
 * Yang diuji:
 *   - hanya manager; 404; kiriman kosong / kolom salah 400
 *   - ubah tiap kolom, "" untuk kolom opsional = dikosongkan, tag dirapikan, foto_url hanya https
 *   - nama menu / nama ukuran kembar (tanpa beda huruf besar-kecil) 409
 *   - minimal satu ukuran aktif per menu, juga saat dua manager mematikan dua ukuran terakhir bersamaan
 *   - harga baru tidak mengubah pesanan lama
 *   - menu tidak aktif hilang dari menu pelanggan; event menu:diubah (+ menu:ketersediaan kalau aktif berubah)
 *
 * Data uji: menu "Uji UM ...", meja UM1, akun um_*, dihapus di akhir.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
const PERAN = ['waiters', 'dapur', 'kasir', 'manager'];
const tiket = {};
const semuaSoket = [];
let server;
let realtime;
let alamat;

const hapusDataUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'UM%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'UM%').del();
  const idMenu = db('menu_items').whereILike('nama', 'Uji UM%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').whereILike('nama', 'Uji UM%').del();
  await db('users').where('username', 'like', 'um\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `UM ${peran}`, username: `um_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });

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

let urut = 0;
/** Menu uji baru dengan ukuran tertentu. Hasil: { id, varian: { nama: id } } */
const buatMenu = async (varian = [{ nama: 'Reguler', harga: 10000 }]) => {
  urut += 1;
  const [m] = await db('menu_items').insert({ nama: `Uji UM Menu ${urut}`, kategori: 'makanan', kelas_masak: 'normal' }).returning('id');
  const v = await db('menu_variants').insert(varian.map((x) => ({ menu_item_id: m.id, ...x }))).returning(['id', 'nama']);
  return { id: m.id, varian: Object.fromEntries(v.map((x) => [x.nama, x.id])) };
};

const sebagai = (peran) => ({
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const manager = sebagai('manager');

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

test('hak akses: hanya manager; tanpa login 401; 404; kiriman kosong 400', async () => {
  const m = await buatMenu();
  assert.equal((await request(app).patch(`/api/v1/menu/${m.id}`).send({ andalan: true })).status, 401);
  for (const peran of ['waiters', 'dapur', 'kasir']) {
    assert.equal((await sebagai(peran).patch(`/menu/${m.id}`, { andalan: true })).status, 403, peran);
    assert.equal((await sebagai(peran).patch(`/menu-variants/${m.varian.Reguler}`, { harga: 1 })).status, 403, peran);
  }
  const tidakAda = await manager.patch('/menu/999999999', { andalan: true });
  assert.deepEqual([tidakAda.status, tidakAda.body.message], [404, 'Menu tidak ditemukan']);
  const varianTidakAda = await manager.patch('/menu-variants/999999999', { harga: 1000 });
  assert.deepEqual([varianTidakAda.status, varianTidakAda.body.message], [404, 'Varian tidak ditemukan']);

  const kosong = await manager.patch(`/menu/${m.id}`, {});
  assert.equal(kosong.status, 400);
  assert.deepEqual(kosong.body.errors, [{ field: 'body', message: 'Kirim minimal satu kolom yang diubah' }]);
  assert.equal((await manager.patch(`/menu/${m.id}`, { kolom_asing: 1 })).status, 400, 'kolom asing dibuang lalu kosong');
});

test('ubah menu: semua kolom, "" = dikosongkan, tag dirapikan, jawaban sama dengan item GET /menu', async () => {
  const m = await buatMenu([
    { nama: 'Sedang', harga: 120000 },
    { nama: 'Besar', harga: 125000 },
  ]);
  const res = await manager.patch(`/menu/${m.id}`, {
    nama: '  Uji UM Bakakak Spesial  ',
    kategori: 'cemilan',
    deskripsi: 'Ayam kampung bakar 😋',
    satuan: 'ekor',
    tag: ['Ayam', 'bakar'],
    kelas_masak: 'lama',
    andalan: true,
    foto_url: 'https://contoh.example/bakakak.jpg',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.data;
  assert.deepEqual(
    [d.id, d.nama, d.kategori, d.deskripsi, d.satuan, d.tag, d.kelas_masak, d.andalan, d.foto_url, d.aktif, d.harga_mulai],
    [m.id, 'Uji UM Bakakak Spesial', 'cemilan', 'Ayam kampung bakar 😋', 'ekor', ['ayam', 'bakar'], 'lama', true, 'https://contoh.example/bakakak.jpg', true, 120000],
  );
  assert.deepEqual(d.varian.map((v) => [v.nama, v.harga, v.aktif]), [['Sedang', 120000, true], ['Besar', 125000, true]]);

  const kosongkan = await manager.patch(`/menu/${m.id}`, { deskripsi: '', satuan: null, foto_url: '', tag: [] });
  assert.equal(kosongkan.status, 200);
  assert.deepEqual([kosongkan.body.data.deskripsi, kosongkan.body.data.satuan, kosongkan.body.data.foto_url, kosongkan.body.data.tag], [null, null, null, []]);
  assert.equal(kosongkan.body.data.nama, 'Uji UM Bakakak Spesial', 'kolom yang tidak dikirim tetap');
});

test('isi salah ditolak 400: foto bukan https, kategori/kelas asing, tag aneh, harga di luar batas', async () => {
  const m = await buatMenu();
  const kasus = [
    [`/menu/${m.id}`, { foto_url: 'javascript:alert(1)' }, 'foto_url'],
    [`/menu/${m.id}`, { foto_url: 'http://contoh.example/a.jpg' }, 'foto_url'],
    [`/menu/${m.id}`, { kategori: 'dessert' }, 'kategori'],
    [`/menu/${m.id}`, { kelas_masak: 'kilat' }, 'kelas_masak'],
    [`/menu/${m.id}`, { tag: ['pedas manis'] }, 'tag.0'],
    [`/menu/${m.id}`, { tag: ['ayam', 'AYAM'] }, 'tag.1'],
    [`/menu/${m.id}`, { tag: Array.from({ length: 11 }, (_, i) => `t${i}`) }, 'tag'],
    [`/menu/${m.id}`, { nama: '   ' }, 'nama'],
    [`/menu/${m.id}`, { deskripsi: 'x'.repeat(501) }, 'deskripsi'],
    [`/menu-variants/${m.varian.Reguler}`, { harga: 0 }, 'harga'],
    [`/menu-variants/${m.varian.Reguler}`, { harga: 1_000_001 }, 'harga'],
    [`/menu-variants/${m.varian.Reguler}`, { harga: 1500.5 }, 'harga'],
    [`/menu-variants/${m.varian.Reguler}`, { nama: '' }, 'nama'],
  ];
  for (const [url, body, field] of kasus) {
    const res = await manager.patch(url, body);
    assert.equal(res.status, 400, `${url} ${JSON.stringify(body)}`);
    assert.equal(res.body.errors[0].field, field, JSON.stringify(body));
  }
});

test('nama kembar 409 tanpa beda huruf besar-kecil; nama sendiri boleh disimpan ulang', async () => {
  const a = await buatMenu();
  const b = await buatMenu([
    { nama: 'Es', harga: 15000 },
    { nama: 'Panas', harga: 15000 },
  ]);
  const namaA = (await db('menu_items').where({ id: a.id }).first('nama')).nama;
  const kembar = await manager.patch(`/menu/${b.id}`, { nama: namaA.toUpperCase() });
  assert.deepEqual([kembar.status, kembar.body.message], [409, 'Nama menu sudah dipakai']);
  assert.equal((await manager.patch(`/menu/${a.id}`, { nama: namaA.toLowerCase() })).status, 200, 'ganti huruf menu sendiri boleh');

  const varianKembar = await manager.patch(`/menu-variants/${b.varian.Panas}`, { nama: ' es ' });
  assert.deepEqual([varianKembar.status, varianKembar.body.message], [409, 'Nama varian sudah dipakai di menu ini']);
  assert.equal((await manager.patch(`/menu-variants/${b.varian.Panas}`, { nama: 'Hangat' })).status, 200);
  assert.equal((await manager.patch(`/menu-variants/${a.varian.Reguler}`, { nama: 'Es' })).status, 200, 'nama sama di menu lain boleh');
});

test('minimal satu ukuran aktif per menu, juga saat dua manager menekan bersamaan', async () => {
  const m = await buatMenu([
    { nama: 'Sedang', harga: 50000 },
    { nama: 'Besar', harga: 85000 },
  ]);
  const [x, y] = await Promise.all([
    manager.patch(`/menu-variants/${m.varian.Sedang}`, { aktif: false }),
    manager.patch(`/menu-variants/${m.varian.Besar}`, { aktif: false }),
  ]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  const ditolak = x.status === 409 ? x : y;
  assert.equal(ditolak.body.message, 'Menu harus punya minimal 1 varian aktif');
  const aktif = await db('menu_variants').where({ menu_item_id: m.id, aktif: true }).count('* as n').first();
  assert.equal(aktif.n, 1);

  // Menyalakan lagi dan mematikan ukuran yang sudah mati tidak terkena aturan ini
  const mati = x.status === 200 ? m.varian.Sedang : m.varian.Besar;
  assert.equal((await manager.patch(`/menu-variants/${mati}`, { aktif: false })).status, 200);
  assert.equal((await manager.patch(`/menu-variants/${mati}`, { aktif: true })).status, 200);
});

test('harga baru tidak mengubah pesanan lama; harga_mulai ikut berubah', async () => {
  const m = await buatMenu([{ nama: 'Reguler', harga: 20000 }]);
  const [meja] = await db('tables')
    .insert({ nomor: 'UM1', area: 'indoor', kapasitas: 4, qr_token: crypto.randomBytes(18).toString('base64url') })
    .returning('id');
  const [k] = await db('dining_sessions').insert({ table_id: meja.id, jumlah_orang: 2, token: crypto.randomBytes(24).toString('base64url') }).returning('id');
  const [p] = await db('orders').insert({ dining_session_id: k.id, sumber: 'waiters', status: 'diterima', waktu_masuk_dapur: db.fn.now() }).returning('id');
  const [item] = await db('order_items')
    .insert({ order_id: p.id, menu_variant_id: m.varian.Reguler, nama_menu: 'Uji UM', nama_varian: 'Reguler', harga_satuan: 20000, jumlah: 2 })
    .returning('id');

  const res = await manager.patch(`/menu-variants/${m.varian.Reguler}`, { harga: 25000 });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.harga_mulai, 25000);
  assert.equal((await db('order_items').where({ id: item.id }).first()).harga_satuan, 20000);
});

test('menu tidak dijual lagi: hilang dari menu pelanggan, staf tetap melihat dengan ?aktif=semua; event terkirim', async () => {
  const m = await buatMenu();
  const pelanggan = await hp({});
  await new Promise((selesai) => pelanggan.emit('join', { tipe: 'menu' }, selesai));
  const dapur = await hp({ token: tiket.dapur });

  const diubahPelanggan = tungguEvent(pelanggan, 'menu:diubah', (isi) => isi.menu_item_id === m.id);
  const diubahDapur = tungguEvent(dapur, 'menu:diubah', (isi) => isi.menu_item_id === m.id);
  const ketersediaan = tungguEvent(pelanggan, 'menu:ketersediaan', (isi) => isi.menu_item_id === m.id);
  const res = await manager.patch(`/menu/${m.id}`, { aktif: false });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.bisa_dipesan, false);

  const isi = await diubahPelanggan;
  assert.ok(!Number.isNaN(Date.parse(isi.diperbarui)));
  await diubahDapur;
  assert.equal((await ketersediaan).bisa_dipesan, false);

  const publik = await request(app).get('/api/v1/public/menu');
  const semuaPublik = publik.body.data.kategori.flatMap((k) => k.items.map((i) => i.id));
  assert.equal(semuaPublik.includes(m.id), false);
  const staf = await request(app).get('/api/v1/menu?aktif=semua').set('Authorization', `Bearer ${tiket.kasir}`);
  assert.equal(staf.body.data.kategori.flatMap((k) => k.items).find((i) => i.id === m.id).aktif, false);

  // Ubah harga saja: menu:diubah terkirim, menu:ketersediaan tidak perlu
  let ketersediaanLagi = false;
  const catat = (x) => {
    if (x.menu_item_id === m.id) ketersediaanLagi = true;
  };
  pelanggan.on('menu:ketersediaan', catat);
  const diubahLagi = tungguEvent(pelanggan, 'menu:diubah', (x) => x.menu_item_id === m.id);
  assert.equal((await manager.patch(`/menu-variants/${m.varian.Reguler}`, { harga: 11000 })).status, 200);
  await diubahLagi;
  pelanggan.off('menu:ketersediaan', catat);
  assert.equal(ketersediaanLagi, false);
});
