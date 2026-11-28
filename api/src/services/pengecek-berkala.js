/**
 * Pengecek berkala (kontrak API "Pengecek berkala"): tugas kecil yang berjalan di dalam server backend.
 *
 *   Lewati antrean | tiap 30 detik | `dipanggil` > antrean.toleransi_panggil_menit -> `dilewati`
 *   Batal booking  | tiap 1 menit  | `aktif` dan lewat jam booking + booking.toleransi_telat_menit -> `batal_otomatis`
 *
 * (Analisis survei ulang ditambahkan di sini saat fiturnya dibuat.)
 * Tidak dijalankan saat tes; tes memanggil fungsinya langsung.
 */
import { env } from '../config/env.js';
import { lewatiAntreanKedaluwarsa } from './antrean.service.js';
import { batalkanBookingTerlambat } from './booking.service.js';

const JEDA_LEWATI_ANTREAN_MS = 30_000;
const JEDA_BATAL_BOOKING_MS = 60_000;

/** Jalankan tugas tiap `jeda` ms, tanpa tumpang tindih kalau satu putaran lebih lama dari jedanya */
const jadwalkan = (nama, jeda, tugas) => {
  let sedangJalan = false;
  const id = setInterval(async () => {
    if (sedangJalan) return;
    sedangJalan = true;
    try {
      await tugas();
    } catch (err) {
      if (!env.isTest) console.error(`[pengecek berkala] ${nama} gagal`, err);
    } finally {
      sedangJalan = false;
    }
  }, jeda);
  id.unref(); // tidak menahan proses Node tetap hidup saat shutdown
  return id;
};

/** Mulai semua pengecek. Mengembalikan fungsi untuk menghentikannya */
export const mulaiPengecekBerkala = () => {
  const daftar = [
    jadwalkan('lewati antrean', JEDA_LEWATI_ANTREAN_MS, lewatiAntreanKedaluwarsa),
    jadwalkan('batal booking', JEDA_BATAL_BOOKING_MS, batalkanBookingTerlambat),
  ];
  return () => daftar.forEach(clearInterval);
};
