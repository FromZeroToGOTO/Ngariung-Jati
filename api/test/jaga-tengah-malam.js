/**
 * Dimuat sebelum setiap file tes (`--import`, lihat script "test" di package.json). Bukan file tes.
 *
 * Banyak tes memakai "hari ini" menurut WIB (nomor antrean harian, booking, dasbor, laporan) dan membuka restoran
 * pukul 00:00–23:59. Kalau tes kebetulan berjalan tepat sebelum tengah malam (mis. CI setelah push pukul 23.58),
 * dua hal salah walau kodenya benar:
 *   - pukul 23.59 restoran dianggap tutup (aturan buka: jam < jam_tutup), jadi pendaftaran antrean ditolak 409;
 *   - tanggal WIB berganti di tengah tes, jadi data yang dibuat "hari ini" tidak ditemukan lagi sesudahnya.
 * Karena itu, kalau sisa waktu sebelum 00:00 WIB kurang dari 2 menit, tes menunggu sampai tengah malam lewat
 * (paling lama 2 menit). Di luar jendela itu tidak ada penundaan.
 */
const JENDELA_DETIK = 2 * 60;
const DETIK_SEHARI = 24 * 60 * 60;
const WIB_MS = 7 * 60 * 60 * 1000; // WIB = UTC+7, tanpa jam musim panas

const detikHariIniWib = () => Math.floor(((Date.now() + WIB_MS) % (DETIK_SEHARI * 1000)) / 1000);

const sisa = DETIK_SEHARI - detikHariIniWib();
if (sisa <= JENDELA_DETIK) {
  console.log(`[tes] ${sisa} detik menjelang 00:00 WIB: menunggu tanggal berganti supaya tes "hari ini" tetap benar`);
  await new Promise((selesai) => setTimeout(selesai, (sisa + 2) * 1000));
}
