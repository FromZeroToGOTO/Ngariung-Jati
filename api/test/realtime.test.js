/**
 * Tes real-time (langkah 8.2): server sungguhan dinyalakan, lalu "HP palsu" menyambung
 * seperti HP staf dan pelanggan asli.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

// Harus diatur SEBELUM modul aplikasi dimuat (env.js membacanya saat import)
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime, emitTo, ROOM_MENU, roomAntrean, roomKunjungan } = await import('../src/realtime/socket.js');

const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const ROOM_STAF = ['reception', 'waiters', 'kitchen', 'cashier', 'manager'];
const PESAN_SESI_BERAKHIR = 'Sesi login berakhir, silakan login kembali';

let server;
let realtime;
let alamat;
const tiket = {};
const idUser = {};
const antrean = []; // { id, token }
let kunjungan; // { id, token }
const semuaSoket = [];

const buatTiket = (peran, opsi = { expiresIn: '1h' }) =>
  jwt.sign({ peran }, env.jwtSecret, { subject: String(idUser[peran]), ...opsi });

const bersihkan = async () => {
  await db('dining_session_tables')
    .whereIn('dining_session_id', db('dining_sessions').where('token', 'like', 'rtkunjungan%').select('id'))
    .del();
  await db('dining_sessions').where('token', 'like', 'rtkunjungan%').del();
  await db('queue_entries').where('token', 'like', 'rtantrean%').del();
  await db('tables').where('nomor', 'like', 'RT%').del();
  await db('users').where('username', 'like', 'rt\\_%').del();
};

before(async () => {
  await bersihkan();

  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `RT ${peran}`, username: `rt_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) idUser[peran] = id;
  for (const peran of PERAN) tiket[peran] = buatTiket(peran);

  // 7 antrean (untuk tes batas room) dan 1 kunjungan, token dibuat sendiri
  const baris = await db('queue_entries')
    .insert(
      Array.from({ length: 7 }, (_, i) => ({
        tanggal: '2000-01-01',
        nomor: 900 + i,
        nama: `RT ${i}`,
        no_hp: `62899000000${i}`,
        jumlah_orang: 2,
        token: `rtantrean${String(i).padStart(10, '0')}`,
      })),
    )
    .returning(['id', 'token']);
  antrean.push(...baris);

  const [meja] = await db('tables').insert({ nomor: 'RT01', area: 'indoor', kapasitas: 4, qr_token: 'rtqrmeja000000001', status: 'terisi' }).returning('id');
  [kunjungan] = await db('dining_sessions')
    .insert({ table_id: meja.id, jumlah_orang: 2, token: 'rtkunjungan0000001' })
    .returning(['id', 'token']);

  server = http.createServer(createApp());
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await bersihkan();
  await db.destroy();
});

/** Sambung seperti HP. Menunggu sampai tersambung atau ditolak */
const hp = (auth) =>
  new Promise((selesai) => {
    const socket = sambung(alamat, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(socket);
    socket.once('connect', () => selesai({ socket, ditolak: null }));
    socket.once('connect_error', (err) => selesai({ socket, ditolak: err.message }));
  });

/** Tunggu satu event, atau 'tidak_ada' kalau tidak datang dalam waktu tertentu */
const tunggu = (socket, event, ms = 300) =>
  new Promise((selesai) => {
    const timer = setTimeout(() => {
      socket.off(event, terima);
      selesai('tidak_ada');
    }, ms);
    function terima(isi) {
      clearTimeout(timer);
      selesai(isi);
    }
    socket.once(event, terima);
  });

const join = (socket, permintaan) => new Promise((selesai) => socket.emit('join', permintaan, selesai));

// Socket.IO menunda join di server sebentar setelah connect; beri jeda kecil sebelum mengirim kabar
const jeda = (ms = 50) => new Promise((selesai) => setTimeout(selesai, ms));

// ===== STAF =====

test('setiap peran staf hanya menerima kabar dari room-nya sendiri', async (t) => {
  const tersambung = {};
  for (const peran of PERAN) tersambung[peran] = (await hp({ token: tiket[peran] })).socket;
  await jeda();

  const harapan = {
    reception: ['penerima_tamu', 'manager'],
    waiters: ['waiters', 'manager'],
    kitchen: ['dapur', 'manager'],
    cashier: ['kasir', 'manager'],
    manager: ['manager'],
  };

  for (const room of ROOM_STAF) {
    await t.test(`room ${room}`, async () => {
      const diterima = PERAN.map((peran) => tunggu(tersambung[peran], 'uji:kabar'));
      emitTo(room, 'uji:kabar', { room });
      const hasil = await Promise.all(diterima);
      const penerima = PERAN.filter((_, i) => hasil[i] !== 'tidak_ada');
      assert.deepEqual(penerima, harapan[room]);
    });
  }
});

test('tiket tidak sah: sambungan DITOLAK', async (t) => {
  const kasus = {
    'tiket acak': 'bukan.tiket.asli',
    'tiket kunci lain': jwt.sign({ peran: 'dapur' }, 'kunci-lain', { subject: String(idUser.dapur) }),
    'tiket kedaluwarsa': buatTiket('dapur', { expiresIn: -10 }),
    'tiket berupa angka': 12345,
    'tiket tanpa tanggal kedaluwarsa': jwt.sign({ peran: 'dapur' }, env.jwtSecret, { subject: String(idUser.dapur) }),
  };
  for (const [nama, token] of Object.entries(kasus)) {
    await t.test(nama, async () => {
      const { ditolak } = await hp({ token });
      assert.equal(ditolak, PESAN_SESI_BERAKHIR);
    });
  }
});

test('akun dinonaktifkan: tidak bisa menyambung sebagai staf', async () => {
  await db('users').where({ id: idUser.kasir }).update({ aktif: false });
  try {
    const { ditolak } = await hp({ token: tiket.kasir });
    assert.equal(ditolak, PESAN_SESI_BERAKHIR);
  } finally {
    await db('users').where({ id: idUser.kasir }).update({ aktif: true });
  }
});

test('sambungan staf diputus otomatis saat tiket kedaluwarsa', async () => {
  const exp = Math.floor(Date.now() / 1000) + 2; // kedaluwarsa 2 detik lagi
  const token = jwt.sign({ peran: 'dapur', exp }, env.jwtSecret, { subject: String(idUser.dapur) });
  const { socket, ditolak } = await hp({ token });
  assert.equal(ditolak, null);

  const alasan = await tunggu(socket, 'disconnect', 4000);
  assert.equal(alasan, 'io server disconnect');
});

// ===== ORANG LUAR / PELANGGAN =====

test('tanpa tiket, join("kitchen") gaya lama ditolak dan tidak menerima kabar dapur', async () => {
  const { socket, ditolak } = await hp({});
  assert.equal(ditolak, null); // pelanggan boleh tersambung

  const jawab = await join(socket, 'kitchen');
  assert.deepEqual(jawab, { ok: false, message: 'Permintaan join tidak valid' });

  const diterima = tunggu(socket, 'pesanan:baru');
  emitTo('kitchen', 'pesanan:baru', { id: 1 });
  assert.equal(await diterima, 'tidak_ada');
});

test('permintaan join yang tidak valid', async (t) => {
  const { socket } = await hp({});
  const kasus = [
    [null, 'Permintaan join tidak valid'],
    [{ tipe: 'kitchen' }, 'Permintaan join tidak valid'],
    [{ tipe: 'constructor', token: antrean[0].token }, 'Permintaan join tidak valid'],
    [{ tipe: 'antrean' }, 'Antrean tidak ditemukan'],
    [{ tipe: 'antrean', token: 'tokensalah00000000' }, 'Antrean tidak ditemukan'],
    [{ tipe: 'kunjungan', token: { $ne: '' } }, 'Kunjungan tidak ditemukan'],
    // Karakter NUL dulu membuat database error ("Terjadi kesalahan pada server"); sekarang ditolak sebelum ke database
    [{ tipe: 'antrean', token: 'a\u0000bcdefghijklmnopq' }, 'Antrean tidak ditemukan'],
    [{ tipe: 'antrean', token: "' OR '1'='1' --  xx" }, 'Antrean tidak ditemukan'],
  ];
  for (const [permintaan, pesan] of kasus) {
    await t.test(JSON.stringify(permintaan), async () => {
      assert.deepEqual(await join(socket, permintaan), { ok: false, message: pesan });
    });
  }
});

test('pelanggan join antreannya sendiri: hanya menerima kabar antrean itu', async () => {
  const { socket: hpA } = await hp({});
  const { socket: hpB } = await hp({});
  assert.deepEqual(await join(hpA, { tipe: 'antrean', token: antrean[0].token }), { ok: true });
  assert.deepEqual(await join(hpB, { tipe: 'antrean', token: antrean[1].token }), { ok: true });

  const diA = tunggu(hpA, 'antrean:status');
  const diB = tunggu(hpB, 'antrean:status');
  emitTo(roomAntrean(antrean[0].id), 'antrean:status', { posisi: 2 });

  assert.deepEqual(await diA, { posisi: 2 });
  assert.equal(await diB, 'tidak_ada'); // B tidak melihat kabar milik A
});

test('pelanggan join kunjungan dan menu', async () => {
  const { socket } = await hp({});
  assert.deepEqual(await join(socket, { tipe: 'kunjungan', token: kunjungan.token }), { ok: true });
  assert.deepEqual(await join(socket, { tipe: 'menu' }), { ok: true });

  const kabarKunjungan = tunggu(socket, 'pesanan:status');
  const kabarMenu = tunggu(socket, 'menu:ketersediaan');
  emitTo(roomKunjungan(kunjungan.id), 'pesanan:status', { id: 57, status: 'dimasak' });
  emitTo(ROOM_MENU, 'menu:ketersediaan', { menu_item_id: 10, tersedia: false });

  assert.deepEqual(await kabarKunjungan, { id: 57, status: 'dimasak' });
  assert.deepEqual(await kabarMenu, { menu_item_id: 10, tersedia: false });
});

test('7 join dikirim BERSAMAAN dari satu sambungan: tepat 5 yang diterima', async () => {
  const { socket } = await hp({});
  const jawaban = await Promise.all(antrean.map(({ token }) => join(socket, { tipe: 'antrean', token })));

  assert.equal(jawaban.filter((j) => j.ok).length, 5);
  assert.equal(jawaban.filter((j) => j.message === 'Terlalu banyak room dalam satu sambungan').length, 2);
});

test('kabar ke beberapa room sekaligus: manager (ada di semua room) hanya menerima SEKALI', async () => {
  const { socket } = await hp({ token: tiket.manager });
  await jeda();

  let jumlah = 0;
  socket.on('uji:sekali', () => {
    jumlah += 1;
  });
  emitTo(['kitchen', 'waiters'], 'uji:sekali', {});
  await jeda(300);
  assert.equal(jumlah, 1);
});

test('satu sambungan pelanggan paling banyak 5 room antrean/kunjungan', async () => {
  const { socket } = await hp({});
  for (let i = 0; i < 5; i += 1) {
    assert.deepEqual(await join(socket, { tipe: 'antrean', token: antrean[i].token }), { ok: true });
  }
  // Join ulang room yang sama tetap boleh (tidak menambah jumlah)
  assert.deepEqual(await join(socket, { tipe: 'antrean', token: antrean[0].token }), { ok: true });
  assert.deepEqual(await join(socket, { tipe: 'antrean', token: antrean[5].token }), {
    ok: false,
    message: 'Terlalu banyak room dalam satu sambungan',
  });
});
