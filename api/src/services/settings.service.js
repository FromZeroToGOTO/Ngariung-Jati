/**
 * Pengaturan restoran (tabel `settings`, kontrak API kelompok K).
 * Manager mengubah angka aturan (jam buka, kuota booking, toleransi, ...) tanpa mengubah kode.
 *
 * Catatan teknis:
 *   - Kolom `nilai` bertipe JSONB, jadi selalu ditulis lewat JSON.stringify.
 *   - Setiap kunci punya aturan nilai sendiri (ATURAN). Kunci di luar daftar tidak bisa diubah lewat API.
 *   - Empat kunci jam saling berkaitan (jam buka/tutup dan jam booking), jadi diperiksa bersama-sama
 *     di dalam transaksi yang mengunci keempat barisnya, supaya dua manager yang mengubah bersamaan
 *     tidak menghasilkan jam yang tidak masuk akal.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';

const POLA_JAM = /^([01]\d|2[0-3]):[0-5]\d$/;

const KUNCI_JAM = ['booking.jam_akhir', 'booking.jam_mulai', 'restoran.jam_buka', 'restoran.jam_tutup'];

const ATURAN = {
  'restoran.jam_buka': { jenis: 'jam', label: 'Jam buka restoran' },
  'restoran.jam_tutup': { jenis: 'jam', label: 'Jam tutup restoran' },
  'restoran.wa_outlet': { jenis: 'nomor_wa', label: 'Nomor WhatsApp outlet' },
  'antrean.toleransi_panggil_menit': { jenis: 'angka', min: 1, max: 30, satuan: 'menit', label: 'Toleransi panggil antrean' },
  'booking.jam_mulai': { jenis: 'jam', label: 'Jam booking paling awal' },
  'booking.jam_akhir': { jenis: 'jam', label: 'Jam booking paling akhir' },
  'booking.maks_per_hari': { jenis: 'angka', min: 0, max: 50, satuan: 'booking', label: 'Maksimal booking per hari' },
  'booking.min_jam_sebelum': { jenis: 'angka', min: 0, max: 72, satuan: 'jam', label: 'Batas paling lambat booking' },
  'booking.maks_hari_ke_depan': { jenis: 'angka', min: 1, max: 60, satuan: 'hari', label: 'Batas paling jauh booking' },
  'booking.toleransi_telat_menit': { jenis: 'angka', min: 5, max: 60, satuan: 'menit', label: 'Toleransi telat booking' },
  'dapur.batas_terlambat_menit': { jenis: 'angka', min: 10, max: 120, satuan: 'menit', label: 'Batas terlambat dapur' },
  'tagihan.pajak_persen': { jenis: 'angka', min: 0, max: 25, satuan: 'persen', label: 'Pajak tagihan' },
};

const nilaiDitolak = (pesan) => HttpError.badRequest('Input tidak valid', [{ field: 'nilai', message: pesan }]);

/** Periksa dan rapikan nilai untuk satu kunci. Mengembalikan nilai yang siap disimpan. */
const periksaNilai = (aturan, nilai) => {
  const { jenis, label } = aturan;

  if (jenis === 'angka') {
    if (typeof nilai !== 'number' || !Number.isInteger(nilai)) {
      throw nilaiDitolak(`${label} harus berupa bilangan bulat`);
    }
    if (nilai < aturan.min || nilai > aturan.max) {
      throw nilaiDitolak(`${label} harus antara ${aturan.min} dan ${aturan.max} ${aturan.satuan}`);
    }
    return nilai;
  }

  if (jenis === 'jam') {
    if (typeof nilai !== 'string' || !POLA_JAM.test(nilai)) {
      throw nilaiDitolak(`${label} harus berformat HH:MM, contoh 09:00`);
    }
    return nilai;
  }

  // nomor_wa: sama seperti nomor HP pelanggan, 08... / +62... / 62... dirapikan menjadi 62...
  if (typeof nilai !== 'string' && !(typeof nilai === 'number' && Number.isInteger(nilai))) {
    throw nilaiDitolak(`${label} harus berupa teks nomor, contoh 628138935935`);
  }
  let nomor = String(nilai).replace(/[\s-]/g, '');
  if (nomor.startsWith('+')) nomor = nomor.slice(1);
  if (nomor.startsWith('0')) nomor = `62${nomor.slice(1)}`;
  if (!/^62\d{8,13}$/.test(nomor)) {
    throw nilaiDitolak(`${label} harus diawali 62 dan berisi 10–15 angka`);
  }
  return nomor;
};

/** Jam buka < jam tutup, dan jam booking berada di dalam jam buka. Jam "HH:MM" bisa dibandingkan sebagai teks */
const periksaUrutanJam = (jam) => {
  const buka = jam['restoran.jam_buka'];
  const tutup = jam['restoran.jam_tutup'];
  const mulai = jam['booking.jam_mulai'];
  const akhir = jam['booking.jam_akhir'];

  if (!(buka < tutup)) throw nilaiDitolak('Jam tutup restoran harus setelah jam buka');
  if (!(mulai <= akhir)) throw nilaiDitolak('Jam booking paling awal tidak boleh setelah jam booking paling akhir');
  if (!(buka <= mulai && akhir < tutup)) {
    throw nilaiDitolak(
      `Jam booking (${mulai}–${akhir}) harus berada di dalam jam buka restoran (${buka}–${tutup})`,
    );
  }
};

/** Bentuk satu pengaturan untuk frontend: diubah_oleh berisi NAMA staf, bukan id */
const kueriPublik = (koneksi) =>
  koneksi('settings')
    .leftJoin('users', 'users.id', 'settings.diubah_oleh')
    .select('settings.kunci', 'settings.nilai', 'settings.deskripsi', 'users.nama as diubah_oleh', 'settings.updated_at');

/** GET /settings: semua pengaturan, urut nama kunci */
export const daftarPengaturan = () => kueriPublik(db).orderBy('settings.kunci');

/**
 * Untuk service lain (antrean, booking, dapur): semua nilai pengaturan sebagai objek biasa,
 * contoh { 'booking.maks_per_hari': 10, 'restoran.jam_buka': '09:00', ... }
 */
export const bacaPengaturan = async (koneksi = db) => {
  const baris = await koneksi('settings').select('kunci', 'nilai');
  return Object.fromEntries(baris.map(({ kunci, nilai }) => [kunci, nilai]));
};

/** PATCH /settings/:kunci */
export const ubahPengaturan = (kunci, nilai, idPengubah) =>
  db.transaction(async (trx) => {
    // Object.hasOwn, bukan ATURAN[kunci] biasa: kunci seperti "constructor" atau "__proto__" adalah
    // properti bawaan setiap objek JavaScript dan tidak boleh dianggap pengaturan yang ada
    const aturan = Object.hasOwn(ATURAN, kunci) ? ATURAN[kunci] : undefined;
    if (!aturan) throw HttpError.notFound('Pengaturan tidak ditemukan');

    // Kunci baris yang akan diperiksa. Urutan kunci selalu sama (abjad) supaya tidak saling menunggu (deadlock)
    const kunciDikunci = aturan.jenis === 'jam' ? KUNCI_JAM : [kunci];
    const baris = await trx('settings').whereIn('kunci', kunciDikunci).orderBy('kunci').forUpdate();
    const nilaiSekarang = Object.fromEntries(baris.map((b) => [b.kunci, b.nilai]));
    if (!Object.hasOwn(nilaiSekarang, kunci)) throw HttpError.notFound('Pengaturan tidak ditemukan');

    const nilaiBaru = periksaNilai(aturan, nilai);
    if (aturan.jenis === 'jam') periksaUrutanJam({ ...nilaiSekarang, [kunci]: nilaiBaru });

    await trx('settings').where({ kunci }).update({ nilai: JSON.stringify(nilaiBaru), diubah_oleh: idPengubah });
    return kueriPublik(trx).where('settings.kunci', kunci).first();
  });
