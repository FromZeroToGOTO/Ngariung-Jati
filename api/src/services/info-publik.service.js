/**
 * GET /public/info (kontrak API kelompok K): info restoran yang aman untuk publik, dipakai halaman depan,
 * formulir waiting list, widget asisten, dan formulir booking.
 *
 * Nama, alamat, fasilitas tetap (config/restoran.js). Jam buka, nomor WhatsApp, dan aturan booking dari tabel
 * settings (bisa diubah manager, berlaku langsung). Tidak ada data pribadi atau angka operasional di sini;
 * keadaan meja/antrean ada di GET /internal/live-status (khusus layanan AI).
 */
import { INFO_RESTORAN } from '../config/restoran.js';
import { bacaPengaturanAntrean, jamSekarangWib } from './antrean.service.js';

/** Booking hanya hari biasa (aturan PIC). Libur nasional diperiksa saat membuat booking */
export const HARI_BOOKING = 'Senin–Jumat';

const BOOKING_BAWAAN = { 'booking.min_jam_sebelum': 6, 'booking.toleransi_telat_menit': 15 };

export const bacaInfoPublik = async () => {
  const pengaturan = { ...BOOKING_BAWAAN, ...(await bacaPengaturanAntrean()) };
  const jamBuka = pengaturan['restoran.jam_buka'];
  const jamTutup = pengaturan['restoran.jam_tutup'];
  const sekarang = jamSekarangWib();
  return {
    nama: INFO_RESTORAN.nama,
    jam_buka: jamBuka,
    jam_tutup: jamTutup,
    // Sama dengan aturan daftar waiting list: buka <= sekarang < tutup (WIB)
    buka_sekarang: jamBuka <= sekarang && sekarang < jamTutup,
    wa: pengaturan['restoran.wa_outlet'],
    alamat: INFO_RESTORAN.alamat,
    fasilitas: [...INFO_RESTORAN.fasilitas],
    // Tarif pajak tagihan (persen, ditambahkan di atas harga menu): catatan di menu dan pratinjau pembagian tagihan
    pajak_persen: Number(pengaturan['tagihan.pajak_persen'] ?? 0),
    booking: {
      hari: HARI_BOOKING,
      min_jam_sebelum: Number(pengaturan['booking.min_jam_sebelum']),
      toleransi_telat_menit: Number(pengaturan['booking.toleransi_telat_menit']),
    },
  };
};
