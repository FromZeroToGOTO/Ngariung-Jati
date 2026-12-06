/**
 * Pengecek berkala (kontrak API "Pengecek berkala"): tugas kecil yang berjalan di dalam server backend.
 *
 *   Lewati antrean        | tiap 30 detik | `dipanggil` > antrean.toleransi_panggil_menit -> `dilewati`
 *   Batal booking         | tiap 1 menit  | `aktif` lewat jam booking + booking.toleransi_telat_menit -> `batal_otomatis`
 *   Pengingat booking     | tiap 1 menit  | `aktif` yang mulai <= 30 menit lagi, belum diingatkan -> `booking:pengingat`
 *   Tutup antrean kemarin | tiap 5 menit  | antrean hari sebelumnya yang masih aktif -> batal / dilewati / duduk
 *   Analisis survei ulang | tiap 10 menit | `gagal`, atau `menunggu` > 2 menit, dan percobaan < 3 -> kirim ulang ke AI
 *   Analisis ulasan menu ulang | tiap 10 menit | aturan sama dengan survei, untuk tabel menu_reviews
 *
 * Tidak dijalankan saat tes; tes memanggil fungsinya langsung.
 */
import { env } from '../config/env.js';
import { lewatiAntreanKedaluwarsa, tutupAntreanHariSebelumnya } from './antrean.service.js';
import { batalkanBookingTerlambat, ingatkanBookingDekat } from './booking.service.js';
import { analisisSurveiTertunda } from './survei.service.js';
import { analisisUlasanTertunda } from './ulasan-menu.service.js';

const JEDA_LEWATI_ANTREAN_MS = 30_000;
const JEDA_BATAL_BOOKING_MS = 60_000;
const JEDA_TUTUP_ANTREAN_MS = 5 * 60_000;
const JEDA_ANALISIS_SURVEI_MS = 10 * 60_000;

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
    jadwalkan('batal booking', JEDA_BATAL_BOOKING_MS, () => batalkanBookingTerlambat()),
    jadwalkan('pengingat booking', JEDA_BATAL_BOOKING_MS, () => ingatkanBookingDekat()),
    jadwalkan('tutup antrean kemarin', JEDA_TUTUP_ANTREAN_MS, tutupAntreanHariSebelumnya),
    jadwalkan('analisis survei ulang', JEDA_ANALISIS_SURVEI_MS, analisisSurveiTertunda),
    jadwalkan('analisis ulasan menu ulang', JEDA_ANALISIS_SURVEI_MS, analisisUlasanTertunda),
  ];
  return () => daftar.forEach(clearInterval);
};
