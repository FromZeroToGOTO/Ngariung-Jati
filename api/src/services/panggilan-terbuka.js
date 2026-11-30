/**
 * Pembaca panggilan pelayan yang masih TERBUKA (belum ditangani) di tabel `waiter_calls` (migration 009).
 * Dipisah dari panggil-pelayan.service.js supaya kunjungan.service.js dan pesanan.service.js bisa memakainya
 * tanpa import yang saling melingkar.
 */
import { db } from '../db/knex.js';

/**
 * Kolom SELECT "waktu panggilan terbuka kunjungan ini" (atau null) bernama `panggil_pelayan`.
 * `kolomId` = kolom id kunjungan di kueri pemanggil, mis. 'k.id' (ditulis di kode, bukan dari pengguna).
 */
export const kueriPanggilanTerbuka = (kolomId) =>
  db.raw(
    `(SELECT w.waktu_panggil FROM waiter_calls w WHERE w.dining_session_id = ${kolomId} AND w.waktu_ditangani IS NULL) AS panggil_pelayan`,
  );

/** Waktu panggilan terbuka satu kunjungan, atau null */
export const bacaPanggilanTerbuka = async (idKunjungan, koneksi = db) =>
  (await koneksi('waiter_calls').where({ dining_session_id: idKunjungan }).whereNull('waktu_ditangani').first('waktu_panggil'))
    ?.waktu_panggil ?? null;
