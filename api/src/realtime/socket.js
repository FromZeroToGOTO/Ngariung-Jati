/**
 * Real-time (Socket.IO), sesuai docs/kontrak-api.md bagian "Real-time".
 *
 * STAF (wajib login): sambung dengan tiket login, lalu OTOMATIS dimasukkan ke room sesuai peran.
 *   const socket = io({ auth: { token } })
 *   penerima_tamu -> reception, waiters -> waiters + reception, dapur -> kitchen, kasir -> cashier,
 *   manager -> semua room staf + manager.
 *   Waiters ikut reception sejak 30 Nov karena juga membuka halaman Antrean, Meja, dan Booking.
 *   Tiket tidak sah -> sambungan ditolak "Sesi login berakhir, silakan login kembali".
 *   Sambungan diputus saat tiket kedaluwarsa (12 jam).
 *
 * PELANGGAN (tanpa login): minta bergabung dengan token miliknya, dicek ke database.
 *   socket.emit('join', { tipe: 'antrean' | 'kunjungan' | 'menu', token }, (jawab) => ...)
 *   jawab = { ok: true } atau { ok: false, message }
 *
 * Room staf TIDAK bisa diminta lewat 'join'. Jadi orang luar tidak bisa mengintip dapur atau antrean.
 */
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../db/knex.js';
import { periksaToken } from '../services/auth.service.js';

/** Room staf per peran */
export const ROOM_STAF = {
  penerima_tamu: 'reception',
  waiters: 'waiters',
  dapur: 'kitchen',
  kasir: 'cashier',
};
/** Room khusus manager (mis. survei:baru). Manager juga ikut di semua room staf */
export const ROOM_MANAGER = 'manager';
const ROOM_SEMUA_MANAGER = [...Object.values(ROOM_STAF), ROOM_MANAGER];
/** Room yang dimasuki tiap peran. emitTo ke beberapa room dikirim sekali, jadi tidak ada kabar dobel */
const ROOM_PER_PERAN = {
  penerima_tamu: [ROOM_STAF.penerima_tamu],
  waiters: [ROOM_STAF.waiters, ROOM_STAF.penerima_tamu],
  dapur: [ROOM_STAF.dapur],
  kasir: [ROOM_STAF.kasir],
  manager: ROOM_SEMUA_MANAGER,
};

/** Room pelanggan (nama memakai id internal, bukan token) */
export const ROOM_MENU = 'menu';
export const roomAntrean = (idAntrean) => `antrean:${idAntrean}`;
export const roomKunjungan = (idKunjungan) => `kunjungan:${idKunjungan}`;

/** Satu sambungan pelanggan paling banyak masuk sekian room antrean/kunjungan */
const MAKS_ROOM_PELANGGAN = 5;

/** Bentuk token publik (antrean, kunjungan): acak base64url, 16-100 karakter */
const POLA_TOKEN = /^[A-Za-z0-9_-]{16,100}$/;

/** setTimeout di Node tidak bisa lebih dari ~24,8 hari (2^31-1 ms); lebih dari itu dijalankan seketika */
const MAKS_JEDA_TIMER = 2 ** 31 - 1;

const PESAN_SESI_BERAKHIR = 'Sesi login berakhir, silakan login kembali';
const PESAN_JOIN_TIDAK_VALID = 'Permintaan join tidak valid';

const JENIS_JOIN = {
  antrean: { tabel: 'queue_entries', room: roomAntrean, tidakDitemukan: 'Antrean tidak ditemukan' },
  kunjungan: { tabel: 'dining_sessions', room: roomKunjungan, tidakDitemukan: 'Kunjungan tidak ditemukan' },
};

let io;

/** Pemeriksaan saat menyambung: kalau membawa tiket, tiketnya harus sah */
const periksaSambungan = async (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (token === undefined || token === null || token === '') return next(); // pelanggan

  if (typeof token !== 'string') return next(new Error(PESAN_SESI_BERAKHIR));
  try {
    socket.data.user = await periksaToken(token);
    // Tiket buatan login selalu punya exp. Tanpa exp, sambungan tidak bisa diputus tepat waktu: tolak
    const { exp } = jwt.decode(token);
    if (!Number.isFinite(exp)) return next(new Error(PESAN_SESI_BERAKHIR));
    socket.data.kedaluwarsa = exp * 1000;
    return next();
  } catch (err) {
    if (!err.statusCode && !env.isTest) console.error(err);
    return next(new Error(err.statusCode === 401 ? PESAN_SESI_BERAKHIR : 'Terjadi kesalahan pada server'));
  }
};

/** Staf: masuk room sesuai peran, dan diputus saat tiket kedaluwarsa */
const pasangStaf = (socket) => {
  const { user, kedaluwarsa } = socket.data;
  socket.join(ROOM_PER_PERAN[user.peran]);

  // Putus saat tiket kedaluwarsa. Kalau masa tiket sangat panjang, timer dipasang ulang bertahap
  let pemutus;
  const pasangPemutus = () => {
    const sisa = kedaluwarsa - Date.now();
    if (sisa <= 0) return socket.disconnect(true);
    pemutus = setTimeout(pasangPemutus, Math.min(sisa, MAKS_JEDA_TIMER));
    return undefined;
  };
  pasangPemutus();
  socket.on('disconnect', () => clearTimeout(pemutus));
};

/** Pelanggan (atau siapa pun): join room antrean/kunjungan miliknya, atau room menu */
const tanganiJoin = (socket) => async (permintaan, jawab) => {
  const balas = typeof jawab === 'function' ? jawab : () => {};
  try {
    const { tipe, token } = permintaan && typeof permintaan === 'object' ? permintaan : {};

    if (tipe === 'menu') {
      socket.join(ROOM_MENU);
      return balas({ ok: true });
    }

    const jenis = Object.hasOwn(JENIS_JOIN, tipe ?? '') ? JENIS_JOIN[tipe] : undefined;
    if (!jenis) return balas({ ok: false, message: PESAN_JOIN_TIDAK_VALID });

    // Token kita selalu acak base64url 16-100 karakter. Bentuk lain pasti tidak ada, jadi tidak perlu ke
    // database (juga mencegah karakter aneh seperti NUL membuat query error)
    if (typeof token !== 'string' || !POLA_TOKEN.test(token)) {
      return balas({ ok: false, message: jenis.tidakDitemukan });
    }

    const baris = await db(jenis.tabel).where({ token }).first('id');
    if (!baris) return balas({ ok: false, message: jenis.tidakDitemukan });

    // Hitung jumlah room SETELAH menunggu database. Dari sini sampai join tidak ada await, jadi banyak
    // 'join' yang dikirim bersamaan tetap tidak bisa menembus batas
    const room = jenis.room(baris.id);
    const jumlahRoom = [...socket.rooms].filter((r) => r.startsWith('antrean:') || r.startsWith('kunjungan:')).length;
    if (!socket.rooms.has(room) && jumlahRoom >= MAKS_ROOM_PELANGGAN) {
      return balas({ ok: false, message: 'Terlalu banyak room dalam satu sambungan' });
    }

    socket.join(room);
    return balas({ ok: true });
  } catch (err) {
    if (!env.isTest) console.error(err);
    return balas({ ok: false, message: 'Terjadi kesalahan pada server' });
  }
};

/** Inisialisasi Socket.IO di atas HTTP server yang sama dengan Express */
export const initRealtime = (httpServer) => {
  io = new Server(httpServer, {
    cors: { origin: env.corsOrigin, credentials: true },
  });

  io.use(periksaSambungan);
  io.on('connection', (socket) => {
    if (socket.data.user) pasangStaf(socket);
    socket.on('join', tanganiJoin(socket));
  });

  return io;
};

/**
 * Kirim event ke satu room ATAU beberapa room sekaligus. Aman dipanggil walau realtime belum di-init.
 * Untuk beberapa room, kirim SEKALI dengan array supaya yang ada di lebih dari satu room (manager)
 * tidak menerima kabar dobel:
 *   emitTo([ROOM_STAF.dapur, ROOM_STAF.waiters], 'pesanan:baru', kartu)
 */
export const emitTo = (room, event, payload) => {
  if (io) io.to(room).emit(event, payload);
};
