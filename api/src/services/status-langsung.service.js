/**
 * Status restoran saat ini untuk asisten AI (GET /internal/live-status, kontrak API kelompok J).
 * Juga dipakai jawaban cadangan asisten (asisten.service.js) saat layanan AI mati.
 *
 * Aturan:
 *   - TANPA data pribadi: hanya angka meja, antrean, menu habis, dan booking. Tidak ada nama, nomor HP, token.
 *   - Estimasi tunggu rombongan baru memakai HITUNGAN CADANGAN (estimasi-tunggu.service.js), tidak memanggil
 *     POST /ai/wait-time. Endpoint ini dipanggil layanan AI di tengah menjawab chat, jadi memanggil balik
 *     layanan AI (batas 3 detik) bisa membuat jawaban ini melewati batas waktu asisten sendiri.
 *   - `menu_habis`: `varian: null` = semua ukuran habis (menu ditandai habis, atau semua varian aktifnya habis).
 */
import { db } from '../db/knex.js';
import { bacaKeadaanRestoran, hitungCadangan } from './estimasi-tunggu.service.js';
import { bacaPengaturanAntrean, jamSekarangWib, TANGGAL_HARI_INI } from './antrean.service.js';

/** Ukuran rombongan baru untuk estimasi "kalau daftar sekarang" (sebagian besar meja berisi 4 kursi) */
const UKURAN_GRUP_BARU = 4;

/** Dipakai kalau pengaturan booking belum ada di tabel settings (misalnya database tes tanpa seed) */
const BOOKING_BAWAAN = {
  'booking.jam_mulai': '09:00',
  'booking.jam_akhir': '17:00',
  'booking.maks_per_hari': 10,
  'booking.min_jam_sebelum': 6,
};

/** Booking yang menghabiskan kuota (yang batal tidak dihitung, docs/skema-database.md bagian 4) */
const STATUS_BOOKING_TERHITUNG = ['aktif', 'hadir'];

/** "13:45" -> 825 */
const keMenit = (jam) => {
  const [h, m] = jam.split(':').map(Number);
  return h * 60 + m;
};

const hariIniHariBiasaWib = () => {
  const hari = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', weekday: 'short' }).format(new Date());
  return hari !== 'Sat' && hari !== 'Sun';
};

const bacaMejaPerArea = async () => {
  const baris = await db('tables')
    .where({ aktif: true })
    .groupBy('area')
    .orderBy('area')
    .select('area', db.raw('count(*)::int AS total'), db.raw("count(*) FILTER (WHERE status = 'kosong')::int AS kosong"));
  return Object.fromEntries(baris.map(({ area, total, kosong }) => [area, { total, kosong }]));
};

const bacaAntreanMenunggu = async () => {
  const baris = await db('queue_entries')
    .where({ status: 'menunggu' })
    .whereRaw(`tanggal = ${TANGGAL_HARI_INI}`)
    .first(db.raw('count(*)::int AS grup'), db.raw('coalesce(sum(jumlah_orang), 0)::int AS orang'));
  return { grup: baris?.grup ?? 0, orang: baris?.orang ?? 0 };
};

/** Menu dan varian aktif yang sedang habis. Satu baris per menu kalau semua ukurannya habis */
export const bacaMenuHabis = async () => {
  const baris = await db('menu_items as m')
    .join('menu_variants as v', function varianAktif() {
      this.on('v.menu_item_id', '=', 'm.id').andOnVal('v.aktif', '=', true);
    })
    .where('m.aktif', true)
    .orderBy([{ column: 'm.nama' }, { column: 'v.id' }])
    .select('m.id', 'm.nama as menu', 'm.tersedia as menu_tersedia', 'v.nama as varian', 'v.tersedia as varian_tersedia');

  const perMenu = new Map();
  for (const b of baris) {
    if (!perMenu.has(b.id)) perMenu.set(b.id, { menu: b.menu, tersedia: b.menu_tersedia, varian: [] });
    perMenu.get(b.id).varian.push({ nama: b.varian, tersedia: b.varian_tersedia });
  }

  const habis = [];
  for (const { menu, tersedia, varian } of perMenu.values()) {
    const varianHabis = varian.filter((v) => !v.tersedia);
    if (!tersedia || varianHabis.length === varian.length) habis.push({ menu, varian: null });
    else for (const v of varianHabis) habis.push({ menu, varian: v.nama });
  }
  return habis;
};

/**
 * Bisa booking untuk HARI INI? Hari biasa, kuota masih ada, dan slot terakhir masih memenuhi
 * "paling lambat N jam sebelumnya". Libur nasional belum diperiksa: daftar liburnya baru ada saat fitur
 * booking (minggu 3, `date-holidays`) dibuat; saat itu pakai pemeriksaan yang sama dari service booking.
 */
export const nilaiBookingHariIni = ({ hariBiasa, terpakai, jamSekarang, pengaturan }) => {
  const atur = { ...BOOKING_BAWAAN, ...pengaturan };
  const sisa = Math.max(0, atur['booking.maks_per_hari'] - terpakai);
  const masihSempat = keMenit(atur['booking.jam_akhir']) - keMenit(jamSekarang) >= atur['booking.min_jam_sebelum'] * 60;
  const bisa = hariBiasa && sisa > 0 && masihSempat;
  return { bisa_booking: bisa, sisa_kuota: bisa ? sisa : 0 };
};

const bacaBookingHariIni = async (pengaturan) => {
  const { terpakai } = await db('bookings')
    .whereIn('status', STATUS_BOOKING_TERHITUNG)
    .whereRaw(`(waktu_booking AT TIME ZONE 'Asia/Jakarta')::date = ${TANGGAL_HARI_INI}`)
    .first(db.raw('count(*)::int AS terpakai'));
  return nilaiBookingHariIni({
    hariBiasa: hariIniHariBiasaWib(),
    terpakai,
    jamSekarang: jamSekarangWib(),
    pengaturan,
  });
};

/** Isi `data` GET /internal/live-status. Tidak menerima masukan dari pengguna */
export const bacaStatusLangsung = async () => {
  const pengaturan = await bacaPengaturanAntrean();
  const [keadaan, perArea, antrean, menuHabis, booking] = await Promise.all([
    bacaKeadaanRestoran(),
    bacaMejaPerArea(),
    bacaAntreanMenunggu(),
    bacaMenuHabis(),
    bacaBookingHariIni(pengaturan),
  ]);

  const jamBuka = pengaturan['restoran.jam_buka'];
  const jamTutup = pengaturan['restoran.jam_tutup'];
  const jam = jamSekarangWib();
  const buka = jamBuka <= jam && jam < jamTutup;

  // Restoran tutup: tidak ada perkiraan tunggu yang bermakna
  const estimasi = buka
    ? hitungCadangan({ keadaan, grupDiDepan: antrean.grup, orangDiDepan: antrean.orang, jumlahOrang: UKURAN_GRUP_BARU })
    : null;

  return {
    waktu: new Date().toISOString(),
    restoran: { buka, jam_buka: jamBuka, jam_tutup: jamTutup },
    meja: {
      total: keadaan.meja.total,
      kosong: keadaan.meja.kosong,
      per_area: perArea,
      kosong_per_kapasitas: keadaan.meja.kosong_per_kapasitas,
    },
    antrean: {
      grup_menunggu: antrean.grup,
      orang_menunggu: antrean.orang,
      estimasi_menit: estimasi ? { min: estimasi.estimasi_min, max: estimasi.estimasi_max } : null,
    },
    menu_habis: menuHabis,
    booking_hari_ini: booking,
  };
};
