/**
 * Aturan booking (kontrak API kelompok D) sebagai fungsi murni: tidak membaca database dan tidak memakai jam
 * sistem sendiri (`sekarang` selalu dikirim pemanggil), jadi bisa diuji untuk hari dan jam apa pun.
 * Dipakai booking.service.js, dan saat tamu booking datang (antrean.service.js, kunjungan.service.js).
 *
 *   - hanya Senin–Jumat dan bukan libur nasional (config/libur-nasional.js)
 *   - slot tiap 30 menit dari booking.jam_mulai sampai booking.jam_akhir (WIB)
 *   - kuota booking.maks_per_hari grup per tanggal; yang batal tidak dihitung. 0 = booking ditutup
 *   - paling lambat booking.min_jam_sebelum jam sebelum jam datang (staf boleh melewati aturan ini)
 *   - paling jauh booking.maks_hari_ke_depan hari ke depan
 *   - datang paling lambat booking.toleransi_telat_menit setelah jam booking; lewat itu batal otomatis
 */
import { namaLiburNasional } from '../config/libur-nasional.js';

/** Booking yang menghabiskan kuota (docs/skema-database.md bagian 4) */
export const STATUS_BOOKING_TERHITUNG = ['aktif', 'hadir'];

const JEDA_SLOT_MENIT = 30;
const HARI_MS = 24 * 60 * 60 * 1000;

/** Dipakai kalau pengaturan booking belum ada di tabel settings (misalnya database tes tanpa seed) */
export const BOOKING_BAWAAN = Object.freeze({
  'booking.jam_mulai': '09:00',
  'booking.jam_akhir': '17:00',
  'booking.maks_per_hari': 10,
  'booking.min_jam_sebelum': 6,
  'booking.maks_hari_ke_depan': 14,
  'booking.toleransi_telat_menit': 15,
});

/** Semua pengaturan dari tabel settings + nilai bawaan booking */
export const pengaturanBooking = (pengaturan = {}) => ({ ...BOOKING_BAWAAN, ...pengaturan });

/** "13:45" -> 825 */
const keMenit = (jam) => {
  const [h, m] = jam.split(':').map(Number);
  return h * 60 + m;
};

/** 825 -> "13:45" */
const keJam = (menit) => `${String(Math.floor(menit / 60)).padStart(2, '0')}:${String(menit % 60).padStart(2, '0')}`;

const formatTanggalWib = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const formatJamWib = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const formatTanggalPanjang = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Tanggal WIB sebuah waktu, "2026-11-30" */
export const tanggalWib = (waktu) => formatTanggalWib.format(new Date(waktu));

/** Jam WIB sebuah waktu, "12:30" */
export const jamWib = (waktu) => formatJamWib.format(new Date(waktu));

/** "2026-11-30" -> "Senin, 30 November 2026" */
export const tanggalPanjang = (tanggal) => formatTanggalPanjang.format(new Date(`${tanggal}T00:00:00Z`));

/** "2026-11-30" + "12:30" dibaca sebagai WIB -> Date. WIB tidak punya jam musim panas, jadi selalu +07:00 */
export const waktuWib = (tanggal, jam) => new Date(`${tanggal}T${jam}:00+07:00`);

/** "2026-11-30" + 3 hari -> "2026-12-03" */
export const tambahHari = (tanggal, hari) =>
  new Date(Date.parse(`${tanggal}T00:00:00Z`) + hari * HARI_MS).toISOString().slice(0, 10);

/** Rentang waktu satu tanggal WIB: [00:00, 00:00 besoknya). Dipakai kueri supaya index waktu_booking terpakai */
export const rentangTanggal = (tanggal) => [waktuWib(tanggal, '00:00'), waktuWib(tambahHari(tanggal, 1), '00:00')];

const selisihHari = (dari, ke) => Math.round((Date.parse(`${ke}T00:00:00Z`) - Date.parse(`${dari}T00:00:00Z`)) / HARI_MS);

/** Jam slot: tiap 30 menit dari jam_mulai sampai jam_akhir (termasuk), contoh 09:00, 09:30, ..., 17:00 */
export const daftarJamSlot = (atur) => {
  const slot = [];
  for (let m = keMenit(atur['booking.jam_mulai']); m <= keMenit(atur['booking.jam_akhir']); m += JEDA_SLOT_MENIT) {
    slot.push(keJam(m));
  }
  return slot;
};

/** Batas datang: jam booking + toleransi telat */
export const batasHadir = (waktuBooking, atur) =>
  new Date(new Date(waktuBooking).getTime() + atur['booking.toleransi_telat_menit'] * 60_000);

/**
 * Alasan sebuah tanggal tidak bisa dibooking, atau null kalau bisa. Urutannya tetap: sudah lewat, terlalu jauh,
 * akhir pekan, libur nasional, booking ditutup, kuota penuh. Jam slot diperiksa terpisah (ketersediaan).
 * terpakai = jumlah booking `aktif` + `hadir` pada tanggal itu.
 */
export const alasanTanggal = ({ tanggal, hariIni, atur, terpakai }) => {
  if (tanggal < hariIni) return 'Tanggal sudah lewat';
  const maksHari = atur['booking.maks_hari_ke_depan'];
  if (selisihHari(hariIni, tanggal) > maksHari) return `Booking paling jauh ${maksHari} hari ke depan`;
  const hari = new Date(`${tanggal}T00:00:00Z`).getUTCDay();
  if (hari === 0 || hari === 6) return 'Booking hanya untuk hari biasa (Senin–Jumat)';
  const libur = namaLiburNasional(tanggal);
  if (libur) return `Tanggal ini hari libur nasional (${libur})`;
  if (atur['booking.maks_per_hari'] <= 0) return 'Booking sedang ditutup';
  if (terpakai >= atur['booking.maks_per_hari']) return 'Kuota booking tanggal ini sudah penuh';
  return null;
};

/** Jam datang paling awal yang boleh dipilih: pelanggan N jam dari sekarang, staf mulai sekarang */
const datangPalingAwal = ({ sekarang, atur, staf }) =>
  new Date(sekarang.getTime() + (staf ? 0 : atur['booking.min_jam_sebelum'] * 60 * 60_000));

/** Pesan saat jam yang dipilih terlalu dekat (pelanggan) atau sudah lewat (staf) */
export const pesanJamTerlalu = ({ atur, staf }) =>
  staf ? 'Jam booking sudah lewat' : `Booking paling lambat ${atur['booking.min_jam_sebelum']} jam sebelumnya`;

/** Jam ini masih boleh dipilih sekarang? */
export const jamMasihBisa = ({ tanggal, jam, sekarang, atur, staf }) =>
  waktuWib(tanggal, jam) >= datangPalingAwal({ sekarang, atur, staf });

/**
 * Isi GET /public/bookings/slots (dan versi staf). Tidak bisa -> tetap jawaban biasa dengan `alasan`.
 * Tanggal yang semua slotnya sudah terlalu dekat juga dianggap tidak bisa.
 */
export const ketersediaan = ({ tanggal, sekarang, atur, terpakai, staf = false }) => {
  const tidakBisa = (alasan) => ({ tanggal, bisa_booking: false, alasan, sisa_kuota: 0, slots: [] });

  const alasan = alasanTanggal({ tanggal, hariIni: tanggalWib(sekarang), atur, terpakai });
  if (alasan) return tidakBisa(alasan);

  const slots = daftarJamSlot(atur).map((jam) => ({
    jam,
    tersedia: jamMasihBisa({ tanggal, jam, sekarang, atur, staf }),
  }));
  if (!slots.some((s) => s.tersedia)) return tidakBisa(pesanJamTerlalu({ atur, staf }));

  return { tanggal, bisa_booking: true, sisa_kuota: atur['booking.maks_per_hari'] - terpakai, slots };
};

/**
 * Tamu booking datang (POST /sessions atau POST /queue dengan booking_id); status booking sudah `aktif`.
 * Mengembalikan pesan penolakan (409), atau null kalau boleh. Datang lebih awal di hari yang sama boleh.
 */
export const alasanTolakKedatangan = ({ booking, sekarang, atur }) => {
  // Pengecek berkala membatalkannya paling lambat satu menit lagi; jangan sampai lolos di sela itu
  if (sekarang > batasHadir(booking.waktu_booking, atur)) return 'Booking sudah dibatalkan otomatis karena terlambat';
  const tanggal = tanggalWib(booking.waktu_booking);
  if (tanggal > tanggalWib(sekarang)) return `Booking ini untuk ${tanggalPanjang(tanggal)}, bukan hari ini`;
  return null;
};
