/**
 * Booking tempat (tabel `bookings`, kontrak API kelompok D): sisi pelanggan (tanpa login, memakai token acak)
 * dan sisi penerima tamu/manager. Aturan tanggal dan jam ada di aturan-booking.js.
 *
 *   - Booking tidak mengunci meja. Saat tamu datang: ada meja -> POST /sessions + booking_id, belum ada ->
 *     POST /queue + booking_id (antre di bawah walk-in). Keduanya membuat booking `hadir`.
 *   - Kuota dan "satu nomor HP satu booking aktif per tanggal" diperiksa di dalam transaksi yang memegang
 *     advisory lock per tanggal, jadi booking yang masuk bersamaan tidak bisa melewati kuota. Unique index di
 *     database tetap menjadi pengaman terakhir untuk nomor HP.
 *   - `aktif` yang lewat jam booking + toleransi dibatalkan otomatis oleh pengecek berkala (tiap 1 menit).
 *   - Setiap perubahan mengirim `booking:berubah` ke room reception setelah transaksi selesai.
 *   - Token pelanggan tidak pernah ada di daftar staf; hanya jawaban saat membuat booking yang membawanya,
 *     supaya staf yang mencatat booking dari WhatsApp bisa mengirimkan link booking ke tamu.
 */
import crypto from 'node:crypto';
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { samarkanNomorHp } from '../utils/nomor-hp.js';
import { emitTo, ROOM_STAF } from '../realtime/socket.js';
import { bacaPengaturanAntrean, buatToken } from './antrean.service.js';
import {
  STATUS_BOOKING_TERHITUNG,
  alasanTanggal,
  batasHadir,
  daftarJamSlot,
  jamMasihBisa,
  jamWib,
  ketersediaan,
  pengaturanBooking,
  pesanJamTerlalu,
  rentangTanggal,
  tambahHari,
  tanggalPanjang,
  tanggalWib,
  waktuWib,
} from './aturan-booking.js';

/** Huruf kode booking: tanpa 0/O, 1/I/L, dan U, supaya tidak tertukar saat dibaca atau diucapkan lewat telepon */
const HURUF_KODE = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAKS_PERCOBAAN_KODE = 5;

/** Token publik selalu acak base64url 16-100 karakter (sama dengan antrean dan kunjungan) */
const POLA_TOKEN = /^[A-Za-z0-9_-]{16,100}$/;

const STATUS_BATAL = ['batal_otomatis', 'dibatalkan'];
/** Filter ?status= di GET /bookings */
const FILTER_STATUS = {
  aktif: ['aktif'],
  hadir: ['hadir'],
  batal: STATUS_BATAL,
  batal_otomatis: ['batal_otomatis'],
  dibatalkan: ['dibatalkan'],
};
export const PILIHAN_FILTER_STATUS = ['semua', ...Object.keys(FILTER_STATUS)];

const buatKode = () =>
  `BK-${Array.from({ length: 4 }, () => HURUF_KODE[crypto.randomInt(HURUF_KODE.length)]).join('')}`;

const linkWa = (nomorHp, pesan) => `https://wa.me/${nomorHp}?text=${encodeURIComponent(pesan)}`;

/** "12:30" -> "12.30" (penulisan jam dalam kalimat) */
const jamTitik = (jam) => jam.replace(':', '.');

/** Semua pengaturan (jam buka, WhatsApp outlet, aturan booking) dengan nilai bawaan */
const bacaAturan = async (koneksi = db) => pengaturanBooking(await bacaPengaturanAntrean(koneksi));

/** Booking `aktif` + `hadir` pada satu tanggal WIB */
const hitungTerpakai = async (koneksi, tanggal) => {
  const [awal, akhir] = rentangTanggal(tanggal);
  const { terpakai } = await koneksi('bookings')
    .whereIn('status', STATUS_BOOKING_TERHITUNG)
    .where('waktu_booking', '>=', awal)
    .where('waktu_booking', '<', akhir)
    .first(db.raw('count(*)::int AS terpakai'));
  return terpakai;
};

/** Kabar ke penerima tamu: halaman booking mengambil ulang GET /bookings */
const kabarkan = (aksi, booking) =>
  emitTo(ROOM_STAF.penerima_tamu, 'booking:berubah', {
    aksi,
    booking: { id: booking.id, kode: booking.kode, status: booking.status },
  });

/** Bentuk untuk pelanggan: nomor HP disamarkan, tanpa id internal */
const bentukPublik = (b, atur) => ({
  kode: b.kode,
  nama: b.nama,
  no_hp: samarkanNomorHp(b.no_hp),
  jumlah_orang: b.jumlah_orang,
  tanggal: tanggalWib(b.waktu_booking),
  jam: jamWib(b.waktu_booking),
  waktu_booking: b.waktu_booking,
  batas_hadir: batasHadir(b.waktu_booking, atur),
  catatan: b.catatan,
  status: b.status,
  bisa_dibatalkan: b.status === 'aktif',
  waktu_hadir: b.waktu_hadir,
  waktu_batal: b.waktu_batal,
  link_wa_outlet: linkWa(atur['restoran.wa_outlet'], `Halo, saya booking ${b.kode}`),
});

/** Bentuk untuk staf (item GET /bookings): nomor HP lengkap, sumber, dan pesan pengingat WhatsApp */
const bentukStaf = (b, atur, sekarang = new Date()) => {
  const tanggal = tanggalWib(b.waktu_booking);
  const jam = jamWib(b.waktu_booking);
  const batas = batasHadir(b.waktu_booking, atur);
  const pesan =
    b.status === 'aktif'
      ? `Halo ${b.nama}, ini dari Warung Pengkolan Jati. Mengingatkan booking ${b.kode} untuk ${b.jumlah_orang} ` +
        `orang pada ${tanggalPanjang(tanggal)} pukul ${jamTitik(jam)} WIB. Mohon datang paling lambat pukul ` +
        `${jamTitik(jamWib(batas))} WIB; lewat dari itu booking batal otomatis. Terima kasih.`
      : `Halo ${b.nama}, ini dari Warung Pengkolan Jati tentang booking ${b.kode}`;
  return {
    id: b.id,
    kode: b.kode,
    nama: b.nama,
    no_hp: b.no_hp,
    jumlah_orang: b.jumlah_orang,
    tanggal,
    jam,
    waktu_booking: b.waktu_booking,
    batas_hadir: batas,
    catatan: b.catatan,
    status: b.status,
    sumber: b.dibuat_oleh === null ? 'online' : 'staf',
    terlambat: b.status === 'aktif' && sekarang > batas,
    waktu_hadir: b.waktu_hadir,
    waktu_batal: b.waktu_batal,
    created_at: b.created_at,
    link_wa_pelanggan: linkWa(b.no_hp, pesan),
  };
};

/**
 * GET /public/bookings/slots dan GET /bookings/slots (staf boleh melewati aturan N jam sebelumnya).
 * Tanggal yang tidak bisa tetap dijawab 200 dengan `alasan`.
 */
export const lihatSlot = async (tanggal, { staf = false, sekarang = new Date() } = {}) => {
  const atur = await bacaAturan();
  const terpakai = await hitungTerpakai(db, tanggal);
  return ketersediaan({ tanggal, sekarang, atur, terpakai, staf });
};

/**
 * GET /public/bookings/dates dan GET /bookings/dates: semua tanggal dari hari ini sampai batas paling jauh,
 * untuk pilihan tanggal di formulir booking. Satu kueri untuk semua tanggal.
 */
export const daftarTanggal = async ({ staf = false, sekarang = new Date() } = {}) => {
  const atur = await bacaAturan();
  const hariIni = tanggalWib(sekarang);
  const jumlahHari = atur['booking.maks_hari_ke_depan'];
  const [awal] = rentangTanggal(hariIni);
  const [, akhir] = rentangTanggal(tambahHari(hariIni, jumlahHari));

  const baris = await db('bookings')
    .whereIn('status', STATUS_BOOKING_TERHITUNG)
    .where('waktu_booking', '>=', awal)
    .where('waktu_booking', '<', akhir)
    .groupByRaw('1')
    .select(
      db.raw("to_char(waktu_booking AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS tanggal"),
      db.raw('count(*)::int AS terpakai'),
    );
  const terpakaiPerTanggal = new Map(baris.map((b) => [b.tanggal, b.terpakai]));

  const items = [];
  for (let i = 0; i <= jumlahHari; i += 1) {
    const tanggal = tambahHari(hariIni, i);
    const { slots, ...ringkas } = ketersediaan({
      tanggal,
      sekarang,
      atur,
      terpakai: terpakaiPerTanggal.get(tanggal) ?? 0,
      staf,
    });
    items.push(ringkas);
  }
  return { items };
};

const nomorSudahBooking = (kode) => HttpError.conflict(`Nomor ini sudah punya booking di tanggal tersebut (${kode})`);

/** Booking aktif nomor HP ini pada tanggal itu (atau undefined) */
const cariBookingAktifNomor = (koneksi, noHp, tanggal) => {
  const [awal, akhir] = rentangTanggal(tanggal);
  return koneksi('bookings')
    .where({ no_hp: noHp, status: 'aktif' })
    .where('waktu_booking', '>=', awal)
    .where('waktu_booking', '<', akhir)
    .first('kode');
};

/** Satu percobaan menyimpan booking. Semua aturan dicek ulang di sini, di dalam transaksi */
const simpanBooking = (data, { idStaf, sekarang }) =>
  db.transaction(async (trx) => {
    const staf = idStaf !== null;
    const { tanggal, jam } = data;
    const atur = await bacaAturan(trx);

    if (!daftarJamSlot(atur).includes(jam)) {
      const slot = daftarJamSlot(atur);
      throw HttpError.badRequest('Input tidak valid', [
        {
          field: 'jam',
          message: `Pilih jam booking ${slot[0] ?? atur['booking.jam_mulai']}–${slot.at(-1) ?? atur['booking.jam_akhir']}, tiap 30 menit`,
        },
      ]);
    }

    // Satu pemeriksaan per tanggal pada satu waktu: kuota dan nomor HP ganda aman walau booking datang bersamaan
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`bookings:${tanggal}`]);

    const terpakai = await hitungTerpakai(trx, tanggal);
    const alasan = alasanTanggal({ tanggal, hariIni: tanggalWib(sekarang), atur, terpakai });
    if (alasan) throw HttpError.conflict(alasan);
    if (!jamMasihBisa({ tanggal, jam, sekarang, atur, staf })) throw HttpError.conflict(pesanJamTerlalu({ atur, staf }));

    const ganda = await cariBookingAktifNomor(trx, data.no_hp, tanggal);
    if (ganda) throw nomorSudahBooking(ganda.kode);

    const [baru] = await trx('bookings')
      .insert({
        kode: buatKode(),
        token: buatToken(),
        nama: data.nama,
        no_hp: data.no_hp,
        jumlah_orang: data.jumlah_orang,
        waktu_booking: waktuWib(tanggal, jam),
        catatan: data.catatan ? data.catatan : null,
        dibuat_oleh: idStaf,
      })
      .returning('*');
    return { baru, atur };
  });

/**
 * POST /public/bookings (idStaf null) dan POST /bookings (idStaf = staf yang mencatat).
 * data: { nama, no_hp (sudah 62...), jumlah_orang, tanggal, jam, catatan? }, sudah divalidasi route.
 * Mengembalikan bentuk pelanggan (pelanggan) atau bentuk staf (staf), ditambah token dan link_booking.
 */
export const buatBooking = async (data, { idStaf = null, sekarang = new Date() } = {}) => {
  for (let percobaan = 1; ; percobaan += 1) {
    try {
      const { baru, atur } = await simpanBooking(data, { idStaf, sekarang });
      kabarkan('baru', baru);
      const bentuk = idStaf === null ? bentukPublik(baru, atur) : bentukStaf(baru, atur, sekarang);
      return { ...bentuk, token: baru.token, link_booking: `/booking/${baru.token}` };
    } catch (err) {
      // Kode acak kembar (sangat jarang): coba lagi dengan kode lain
      if (err.code === '23505' && err.constraint === 'bookings_kode_unique' && percobaan < MAKS_PERCOBAAN_KODE) continue;
      // Pengaman terakhir: unique index nomor HP aktif per tanggal
      if (err.code === '23505' && err.constraint === 'bookings_no_hp_aktif_per_hari_unique') {
        const ganda = await cariBookingAktifNomor(db, data.no_hp, data.tanggal);
        throw ganda ? nomorSudahBooking(ganda.kode) : HttpError.conflict('Nomor ini sudah punya booking di tanggal tersebut');
      }
      throw err;
    }
  }
};

const cariDenganToken = async (token) => {
  if (typeof token !== 'string' || !POLA_TOKEN.test(token)) return null;
  return db('bookings').where({ token }).first();
};

/** GET /public/bookings/:token */
export const lihatBookingPublik = async (token) => {
  const booking = await cariDenganToken(token);
  if (!booking) throw HttpError.notFound('Booking tidak ditemukan');
  return bentukPublik(booking, await bacaAturan());
};

/**
 * POST /public/bookings/cek (revisi tim 7 Des): pelanggan yang kehilangan link bookingnya (riwayat terhapus, ganti
 * HP) menemukannya lagi dengan KODE + NOMOR HP saat booking. Kode saja terlalu pendek untuk dijadikan kunci (bisa
 * ditebak), jadi keduanya harus cocok; salah satu salah -> pesan yang sama, supaya tidak bisa dipakai menebak kode
 * yang ada. Semua status dikembalikan (aktif, hadir, batal), karena halaman statusnya sudah menjelaskan masing-masing.
 */
export const PESAN_CEK_BOOKING_GAGAL = 'Kode booking atau nomor HP tidak cocok';

export const cariBookingDenganKode = async ({ kode, no_hp: noHp }) => {
  const booking = await db('bookings').where({ kode, no_hp: noHp }).first('token');
  if (!booking) throw HttpError.notFound(PESAN_CEK_BOOKING_GAGAL);
  return { token: booking.token, link_booking: `/booking/${booking.token}` };
};

/** PATCH /public/bookings/:token/cancel: pelanggan membatalkan bookingnya sendiri (kuota kembali) */
export const batalkanBookingPublik = async (token) => {
  const booking = await cariDenganToken(token);
  if (!booking) throw HttpError.notFound('Booking tidak ditemukan');

  const [batal] = await db('bookings')
    .where({ id: booking.id, status: 'aktif' })
    .update({ status: 'dibatalkan', waktu_batal: db.fn.now() })
    .returning('*');
  if (!batal) throw HttpError.conflict('Booking ini sudah tidak aktif');

  kabarkan('dibatalkan', batal);
  return bentukPublik(batal, await bacaAturan());
};

/** Pencarian kode, nama, atau nomor HP. Nomor boleh ditulis 0812... (disimpan 62812...) */
const terapkanCari = (kueri, cari) => {
  const kata = cari?.trim();
  if (!kata) return;
  const pola = `%${kata.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const angka = kata.replace(/\D/g, '');
  kueri.where((q) => {
    q.whereILike('kode', pola).orWhereILike('nama', pola);
    if (angka.length >= 3) {
      q.orWhere('no_hp', 'like', `%${angka}%`);
      if (angka.startsWith('0')) q.orWhere('no_hp', 'like', `%62${angka.slice(1)}%`);
    }
  });
};

/**
 * GET /bookings: satu tanggal WIB (bawaan hari ini), urut jam datang, dibagi per halaman.
 * `ringkasan` selalu untuk seluruh tanggal itu (tidak ikut filter status/cari).
 */
export const daftarBookingStaf = async ({ tanggal, status = 'semua', cari, page = 1, limit = 20 }, sekarang = new Date()) => {
  const hari = tanggal ?? tanggalWib(sekarang);
  const [awal, akhir] = rentangTanggal(hari);
  const satuHari = () => db('bookings').where('waktu_booking', '>=', awal).where('waktu_booking', '<', akhir);

  const dasar = satuHari();
  if (status !== 'semua') dasar.whereIn('status', FILTER_STATUS[status]);
  terapkanCari(dasar, cari);

  const [atur, [{ total }], baris, perStatus] = await Promise.all([
    bacaAturan(),
    dasar.clone().count('* as total'),
    dasar
      .clone()
      .orderBy([{ column: 'waktu_booking' }, { column: 'id' }])
      .limit(limit)
      .offset((page - 1) * limit)
      .select('*'),
    satuHari().groupBy('status').select('status', db.raw('count(*)::int AS jumlah')),
  ]);

  const jumlah = Object.fromEntries(perStatus.map((s) => [s.status, s.jumlah]));
  const hitung = (s) => jumlah[s] ?? 0;
  return {
    items: baris.map((b) => bentukStaf(b, atur, sekarang)),
    meta: { page, limit, total },
    ringkasan: {
      tanggal: hari,
      aktif: hitung('aktif'),
      hadir: hitung('hadir'),
      batal: hitung('batal_otomatis') + hitung('dibatalkan'),
      kuota_terpakai: hitung('aktif') + hitung('hadir'),
      kuota_maks: atur['booking.maks_per_hari'],
    },
  };
};

/** PATCH /bookings/:id/status { status: 'dibatalkan' }: hanya dari `aktif` (kontrak D) */
export const batalkanBookingStaf = async (id) => {
  const ada = await db('bookings').where({ id }).first('id');
  if (!ada) throw HttpError.notFound('Booking tidak ditemukan');

  const [batal] = await db('bookings')
    .where({ id, status: 'aktif' })
    .update({ status: 'dibatalkan', waktu_batal: db.fn.now() })
    .returning('*');
  if (!batal) throw HttpError.conflict('Booking ini sudah tidak aktif');

  kabarkan('dibatalkan', batal);
  return bentukStaf(batal, await bacaAturan());
};

/**
 * Pengecek berkala (tiap 1 menit): `aktif` yang lewat jam booking + booking.toleransi_telat_menit ->
 * `batal_otomatis`. Mengembalikan booking yang dibatalkan (untuk tes).
 */
/** Pengingat dikirim saat jam booking tinggal sebanyak ini (revisi tim 7 Des) */
export const MENIT_PENGINGAT_BOOKING = 30;

/**
 * Pengecek berkala (tiap 1 menit): booking `aktif` yang mulai dalam MENIT_PENGINGAT_BOOKING menit dan belum
 * diingatkan -> `booking:pengingat` ke room reception (penerima tamu, waiters, manager), sekali per booking
 * (`waktu_diingatkan`, migration 015). Layar staf hanya berbunyi kalau "Pengingat booking" dinyalakan di perangkat
 * itu. Booking yang dicatat staf kurang dari 30 menit sebelumnya ikut diingatkan di putaran berikutnya.
 * Mengembalikan booking yang diingatkan (untuk tes).
 */
export const ingatkanBookingDekat = async ({ sekarang = new Date() } = {}) => {
  const batas = new Date(sekarang.getTime() + MENIT_PENGINGAT_BOOKING * 60_000);
  const diingatkan = await db('bookings')
    .where({ status: 'aktif' })
    .whereNull('waktu_diingatkan')
    .where('waktu_booking', '>', sekarang)
    .where('waktu_booking', '<=', batas)
    .update({ waktu_diingatkan: sekarang })
    .returning('*');

  for (const b of diingatkan) {
    const jam = jamWib(b.waktu_booking);
    emitTo(ROOM_STAF.penerima_tamu, 'booking:pengingat', {
      id: b.id,
      kode: b.kode,
      nama: b.nama,
      no_hp: b.no_hp,
      jumlah_orang: b.jumlah_orang,
      waktu_booking: b.waktu_booking,
      jam,
      menit_lagi: Math.max(1, Math.round((new Date(b.waktu_booking).getTime() - sekarang.getTime()) / 60_000)),
      link_wa: linkWa(
        b.no_hp,
        `Halo ${b.nama}, kami dari Warung Pengkolan Jati 2 mengingatkan booking ${b.kode} untuk ${b.jumlah_orang} orang ` +
          `hari ini pukul ${jam.replace(':', '.')} WIB. Sampai jumpa!`,
      ),
    });
  }
  return diingatkan;
};

export const batalkanBookingTerlambat = async ({ sekarang = new Date() } = {}) => {
  const atur = await bacaAturan();
  const batasBooking = new Date(sekarang.getTime() - atur['booking.toleransi_telat_menit'] * 60_000);

  const batal = await db('bookings')
    .where({ status: 'aktif' })
    .where('waktu_booking', '<', batasBooking)
    .update({ status: 'batal_otomatis', waktu_batal: db.fn.now() })
    .returning('*');

  for (const b of batal) kabarkan('batal_otomatis', b);
  return batal;
};
