/**
 * Seed 02: 12 pengaturan awal (docs/skema-database.md bagian 13).
 * Manager bisa mengubahnya lewat PATCH /settings/:kunci tanpa mengubah kode.
 *
 * Kolom `nilai` bertipe JSONB, jadi setiap nilai WAJIB dikirim lewat JSON.stringify.
 * Tanpa itu, '09:00' akan error dan '628138935935' tersimpan sebagai angka, bukan teks.
 */
// Diekspor juga untuk tes (api/test) sebagai nilai awal pengaturan
export const PENGATURAN = [
  { kunci: 'restoran.jam_buka', nilai: '09:00', deskripsi: 'Jam buka restoran (HH:MM, WIB)' },
  { kunci: 'restoran.jam_tutup', nilai: '18:00', deskripsi: 'Jam tutup restoran (HH:MM, WIB)' },
  {
    kunci: 'restoran.wa_outlet',
    nilai: '628138935935',
    deskripsi: 'Nomor WhatsApp outlet untuk tombol "Hubungi restoran" (format 62...)',
  },
  {
    kunci: 'antrean.toleransi_panggil_menit',
    nilai: 5,
    deskripsi: 'Menit menunggu pelanggan datang setelah dipanggil, lalu antrean otomatis dilewati',
  },
  { kunci: 'booking.jam_mulai', nilai: '09:00', deskripsi: 'Jam booking paling awal (HH:MM, WIB)' },
  { kunci: 'booking.jam_akhir', nilai: '17:00', deskripsi: 'Jam booking paling akhir (HH:MM, WIB)' },
  {
    kunci: 'booking.maks_per_hari',
    nilai: 10,
    deskripsi: 'Maksimal booking (grup) per hari, booking batal tidak dihitung. 0 = booking ditutup',
  },
  {
    kunci: 'booking.min_jam_sebelum',
    nilai: 6,
    deskripsi: 'Booking paling lambat berapa jam sebelum jam kedatangan',
  },
  {
    kunci: 'booking.maks_hari_ke_depan',
    nilai: 14,
    deskripsi: 'Booking paling jauh berapa hari ke depan',
  },
  {
    kunci: 'booking.toleransi_telat_menit',
    nilai: 15,
    deskripsi: 'Menit toleransi terlambat setelah jam booking, lalu booking batal otomatis',
  },
  {
    kunci: 'dapur.batas_terlambat_menit',
    nilai: 45,
    deskripsi: 'Pesanan belum siap lebih dari sekian menit sejak masuk dapur ditandai terlambat (kartu merah)',
  },
  {
    kunci: 'tagihan.pajak_persen',
    nilai: 10,
    deskripsi: 'Pajak tagihan dalam persen, ditambahkan di atas harga menu. 0 = tanpa pajak',
  },
];

export async function seed(knex) {
  await knex('settings').insert(
    PENGATURAN.map((p) => ({ ...p, nilai: JSON.stringify(p.nilai) })),
  );
}
