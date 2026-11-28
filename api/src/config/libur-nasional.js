/**
 * Hari libur nasional Indonesia untuk aturan booking (kontrak API kelompok D: booking hanya Senin–Jumat dan
 * bukan libur nasional). Cuti bersama tidak termasuk: restoran tetap menerima booking pada hari itu.
 *
 * Acuan: SKB 3 Menteri tentang Hari Libur Nasional dan Cuti Bersama. Tambahkan tahun berikutnya setiap kali
 * SKB baru terbit. Tanggal 2027 yang ditandai "perkiraan" dihitung dari kalender bulan (Hijriah, Imlek,
 * Saka, Waisak) dan wajib dicocokkan dengan SKB 2027.
 *
 * Daftar ini dipakai sebagai pengganti library date-holidays (rencana di docs/skema-database.md): tanpa
 * dependensi baru, dan tanggalnya bisa disamakan persis dengan keputusan pemerintah.
 */
const LIBUR_NASIONAL = Object.freeze({
  // 2026
  '2026-01-01': 'Tahun Baru Masehi',
  '2026-01-16': 'Isra Mikraj Nabi Muhammad SAW',
  '2026-02-17': 'Tahun Baru Imlek',
  '2026-03-19': 'Hari Suci Nyepi',
  '2026-03-21': 'Idul Fitri',
  '2026-03-22': 'Idul Fitri',
  '2026-04-03': 'Wafat Yesus Kristus',
  '2026-04-05': 'Kebangkitan Yesus Kristus',
  '2026-05-01': 'Hari Buruh Internasional',
  '2026-05-14': 'Kenaikan Yesus Kristus',
  '2026-05-27': 'Idul Adha',
  '2026-05-31': 'Hari Raya Waisak',
  '2026-06-01': 'Hari Lahir Pancasila',
  '2026-06-16': 'Tahun Baru Islam',
  '2026-08-17': 'Hari Kemerdekaan Republik Indonesia',
  '2026-08-25': 'Maulid Nabi Muhammad SAW',
  '2026-12-25': 'Kelahiran Yesus Kristus',

  // 2027
  '2027-01-01': 'Tahun Baru Masehi',
  '2027-01-05': 'Isra Mikraj Nabi Muhammad SAW', // perkiraan
  '2027-02-06': 'Tahun Baru Imlek', // perkiraan
  '2027-03-08': 'Hari Suci Nyepi', // perkiraan
  '2027-03-10': 'Idul Fitri', // perkiraan
  '2027-03-11': 'Idul Fitri', // perkiraan
  '2027-03-26': 'Wafat Yesus Kristus',
  '2027-03-28': 'Kebangkitan Yesus Kristus',
  '2027-05-01': 'Hari Buruh Internasional',
  '2027-05-06': 'Kenaikan Yesus Kristus',
  '2027-05-16': 'Idul Adha', // perkiraan
  '2027-05-20': 'Hari Raya Waisak', // perkiraan
  '2027-06-01': 'Hari Lahir Pancasila',
  '2027-06-06': 'Tahun Baru Islam', // perkiraan
  '2027-08-15': 'Maulid Nabi Muhammad SAW', // perkiraan
  '2027-08-17': 'Hari Kemerdekaan Republik Indonesia',
  '2027-12-25': 'Kelahiran Yesus Kristus',
});

/** "2026-12-25" -> "Kelahiran Yesus Kristus", atau null kalau bukan libur nasional */
export const namaLiburNasional = (tanggal) =>
  Object.hasOwn(LIBUR_NASIONAL, tanggal) ? LIBUR_NASIONAL[tanggal] : null;

/** Tahun terakhir yang sudah ada di daftar (untuk tes: daftar perlu diperbarui sebelum tahunnya habis) */
export const TAHUN_TERAKHIR_LIBUR = Math.max(...Object.keys(LIBUR_NASIONAL).map((t) => Number(t.slice(0, 4))));
