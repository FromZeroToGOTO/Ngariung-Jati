/**
 * Booking tempat (tabel `bookings`, kontrak API kelompok D). Tanpa DP, tidak mengunci meja tertentu.
 *
 * Aturan (angka dari `settings`, bisa diubah manager):
 *   - Hanya Senin-Jumat dan bukan libur nasional (library date-holidays, negara ID, jenis "public").
 *   - Slot tiap 30 menit dari booking.jam_mulai sampai booking.jam_akhir (bawaan 09:00-17:00 WIB).
 *   - Kuota booking.maks_per_hari grup per tanggal; booking yang batal (dibatalkan / batal_otomatis) tidak
 *     dihitung. Dicek di dalam transaksi dengan advisory lock per tanggal supaya dua booking bersamaan tidak
 *     melewati kuota.
 *   - Paling lambat booking.min_jam_sebelum jam sebelum jam datang (staf boleh melewati aturan ini).
 *   - Paling jauh booking.maks_hari_ke_depan hari ke depan.
 *   - Satu nomor HP satu booking aktif per tanggal (dicek di kode; unique index database sebagai pengaman).
 *   - Booking `aktif` yang lewat jam booking + booking.toleransi_telat_menit dibatalkan otomatis oleh
 *     pengecek berkala (batalkanBookingTerlambat).
 *
 * Saat tamu datang, booking jadi `hadir` lewat POST /queue + booking_id (antre di bawah walk-in) atau
 * POST /sessions + booking_id (langsung duduk). Keduanya memakai periksaBookingBisaHadir di bawah.
 * Setiap perubahan mengirim event `booking:berubah` { aksi, booking } ke room reception.
 */
import crypto from 'node:crypto';
import Holidays from 'date-holidays';
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { samarkanNomorHp } from '../utils/nomor-hp.js';
import { bacaPengaturan } from './settings.service.js';
import { emitTo, ROOM_STAF } from '../realtime/socket.js';

/** Dipakai kalau tabel settings belum diisi (misalnya database tes tanpa seed) */
const PENGATURAN_BAWAAN = {
  'restoran.wa_outlet': '628138935935',
  'booking.jam_mulai': '09:00',
  'booking.jam_akhir': '17:00',
  'booking.maks_per_hari': 10,
  'booking.min_jam_sebelum': 6,
  'booking.maks_hari_ke_depan': 14,
  'booking.toleransi_telat_menit': 15,
};

const JEDA_SLOT_MENIT = 30;
const STATUS_BATAL = ['dibatalkan', 'batal_otomatis'];
const POLA_TOKEN = /^[A-Za-z0-9_-]{16,100}$/;
/** Huruf kode booking: tanpa 0/O dan 1/I supaya tidak salah baca saat diucapkan */
const HURUF_KODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Tanggal WIB dari kolom waktu_booking (sama dengan unique index di migration 003) */
const TANGGAL_BOOKING = "(waktu_booking AT TIME ZONE 'Asia/Jakarta')::date";

export const PESAN = {
  hariBiasa: 'Booking hanya untuk hari biasa (Senin–Jumat)',
  libur: 'Tanggal ini hari libur nasional',
  lewat: 'Tanggal sudah lewat',
  kuotaPenuhSlot: 'Kuota booking hari ini sudah penuh',
  kuotaPenuh: 'Kuota booking tanggal ini sudah penuh',
  tidakAktif: 'Booking ini sudah tidak aktif',
  tidakDitemukan: 'Booking tidak ditemukan',
};

const bacaPengaturanBooking = async (koneksi = db) => ({ ...PENGATURAN_BAWAAN, ...(await bacaPengaturan(koneksi)) });

// ---------- Tanggal dan jam (WIB, tanpa jam musim panas, jadi +07:00 selalu benar) ----------

/** Tanggal WIB "YYYY-MM-DD" dari sebuah waktu */
export const tanggalWib = (waktu = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(waktu));

const tambahHari = (tanggal, jumlah) => {
  const d = new Date(`${tanggal}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + jumlah);
  return d.toISOString().slice(0, 10);
};

/** "2026-11-30" + "12:30" -> Date (WIB) */
export const waktuWib = (tanggal, jam) => new Date(`${tanggal}T${jam}:00+07:00`);

const keMenit = (jam) => {
  const [h, m] = jam.split(':').map(Number);
  return h * 60 + m;
};
const keJam = (menit) => `${String(Math.floor(menit / 60)).padStart(2, '0')}:${String(menit % 60).padStart(2, '0')}`;

/** Semua slot jam booking: tiap 30 menit dari jam_mulai sampai jam_akhir (termasuk jam_akhir) */
export const daftarSlot = (pengaturan) => {
  const slot = [];
  for (let m = keMenit(pengaturan['booking.jam_mulai']); m <= keMenit(pengaturan['booking.jam_akhir']); m += JEDA_SLOT_MENIT) {
    slot.push(keJam(m));
  }
  return slot;
};

// ---------- Libur nasional ----------

const libur = new Holidays('ID');
const cacheLibur = new Map(); // tahun -> Set("YYYY-MM-DD")

/** Libur nasional Indonesia (jenis "public" di date-holidays). Cuti bersama tidak termasuk */
export const adalahLiburNasional = (tanggal) => {
  const tahun = Number(tanggal.slice(0, 4));
  if (!cacheLibur.has(tahun)) {
    const hari = libur.getHolidays(tahun).filter((h) => h.type === 'public').map((h) => h.date.slice(0, 10));
    cacheLibur.set(tahun, new Set(hari));
  }
  return cacheLibur.get(tahun).has(tanggal);
};

/**
 * Alasan sebuah tanggal tidak bisa dibooking, atau null kalau boleh. Kuota dicek terpisah.
 * `sekarang` bisa diisi supaya mudah diuji.
 */
export const alasanTanggalDitolak = (tanggal, pengaturan, sekarang = new Date()) => {
  const hariIni = tanggalWib(sekarang);
  if (tanggal < hariIni) return PESAN.lewat;
  const maksHari = pengaturan['booking.maks_hari_ke_depan'];
  if (tanggal > tambahHari(hariIni, maksHari)) return `Booking paling jauh ${maksHari} hari ke depan`;
  const hari = new Date(`${tanggal}T12:00:00Z`).getUTCDay(); // 0 Minggu, 6 Sabtu
  if (hari === 0 || hari === 6) return PESAN.hariBiasa;
  if (adalahLiburNasional(tanggal)) return PESAN.libur;
  return null;
};

/** Booking yang memakai kuota pada satu tanggal (yang batal tidak dihitung) */
const hitungKuotaTerpakai = async (koneksi, tanggal) => {
  const { jumlah } = await koneksi('bookings')
    .whereRaw(`${TANGGAL_BOOKING} = ?`, [tanggal])
    .whereNotIn('status', STATUS_BATAL)
    .count('* as jumlah')
    .first();
  return Number(jumlah);
};

// ---------- Bentuk data ----------

const batasHadir = (b, pengaturan) =>
  new Date(new Date(b.waktu_booking).getTime() + pengaturan['booking.toleransi_telat_menit'] * 60_000);

const linkWa = (nomorHp, pesan) => `https://wa.me/${nomorHp}?text=${encodeURIComponent(pesan)}`;

/** "Senin, 30 November 2026 pukul 12.30" */
const formatWaktuWib = (waktu) =>
  `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(waktu))} pukul ${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(waktu))}`;

/** Pelanggan (POST /public/bookings dan GET /public/bookings/:token). Nomor HP disamarkan */
const bentukPublik = (b, pengaturan) => ({
  kode: b.kode,
  nama: b.nama,
  no_hp: samarkanNomorHp(b.no_hp),
  jumlah_orang: b.jumlah_orang,
  waktu_booking: b.waktu_booking,
  batas_hadir: batasHadir(b, pengaturan).toISOString(),
  catatan: b.catatan,
  status: b.status,
  bisa_dibatalkan: b.status === 'aktif',
  token: b.token,
  link_booking: `/booking/${b.token}`,
  link_wa_outlet: linkWa(pengaturan['restoran.wa_outlet'], `Halo, saya booking ${b.kode}`),
});

/** Penerima tamu (item GET /bookings dan isi event booking:berubah). Token tidak pernah dikirim ke staf */
const bentukStaf = (b, pengaturan) => ({
  id: b.id,
  kode: b.kode,
  nama: b.nama,
  no_hp: b.no_hp,
  jumlah_orang: b.jumlah_orang,
  waktu_booking: b.waktu_booking,
  batas_hadir: batasHadir(b, pengaturan).toISOString(),
  catatan: b.catatan,
  status: b.status,
  sumber: b.dibuat_oleh ? 'staf' : 'online',
  waktu_hadir: b.waktu_hadir,
  waktu_batal: b.waktu_batal,
  link_wa_pelanggan: linkWa(
    b.no_hp,
    `Halo ${b.nama}, ini pengingat booking ${b.kode} di Warung Pengkolan Jati: ${formatWaktuWib(b.waktu_booking)} WIB ` +
      `untuk ${b.jumlah_orang} orang. Mohon datang paling lambat ${pengaturan['booking.toleransi_telat_menit']} menit ` +
      'setelah jam booking. Terima kasih.',
  ),
});

const kabarkan = (aksi, booking, pengaturan) =>
  emitTo(ROOM_STAF.penerima_tamu, 'booking:berubah', { aksi, booking: bentukStaf(booking, pengaturan) });

// ---------- Endpoint ----------

/** GET /public/bookings/slots?tanggal= */
export const lihatSlot = async (tanggal, sekarang = new Date()) => {
  const pengaturan = await bacaPengaturanBooking();
  const ditolak = (alasan) => ({ tanggal, bisa_booking: false, alasan, sisa_kuota: 0, slots: [] });

  const alasan = alasanTanggalDitolak(tanggal, pengaturan, sekarang);
  if (alasan) return ditolak(alasan);

  const sisa = Math.max(0, pengaturan['booking.maks_per_hari'] - (await hitungKuotaTerpakai(db, tanggal)));
  if (sisa === 0) return ditolak(PESAN.kuotaPenuhSlot);

  const minJam = pengaturan['booking.min_jam_sebelum'];
  const slots = daftarSlot(pengaturan).map((jam) => ({
    jam,
    tersedia: waktuWib(tanggal, jam).getTime() - sekarang.getTime() >= minJam * 3_600_000,
  }));
  if (!slots.some((s) => s.tersedia)) {
    return { ...ditolak(`Booking paling lambat ${minJam} jam sebelumnya`), sisa_kuota: sisa, slots };
  }
  return { tanggal, bisa_booking: true, sisa_kuota: sisa, slots };
};

const buatKodeUnik = async (koneksi) => {
  for (let i = 0; i < 10; i += 1) {
    const acak = crypto.randomBytes(5);
    const kode = `BK-${[...acak].map((x) => HURUF_KODE[x % HURUF_KODE.length]).join('')}`;
    if (!(await koneksi('bookings').where({ kode }).first())) return kode;
  }
  throw new Error('Gagal membuat kode booking unik');
};

/**
 * POST /public/bookings (idStaf kosong) dan POST /bookings (idStaf terisi, boleh melewati aturan jam minimal).
 * data: { nama, no_hp (sudah 62...), jumlah_orang, tanggal, jam, catatan? }
 */
export const buatBooking = async (data, { idStaf = null, sekarang = new Date() } = {}) => {
  const pengaturan = await bacaPengaturanBooking();

  const alasan = alasanTanggalDitolak(data.tanggal, pengaturan, sekarang);
  if (alasan) throw HttpError.conflict(alasan);

  const slot = daftarSlot(pengaturan);
  if (!slot.includes(data.jam)) {
    throw HttpError.badRequest('Input tidak valid', [
      { field: 'jam', message: `jam harus salah satu slot booking (tiap 30 menit, ${slot[0]}–${slot.at(-1)})` },
    ]);
  }

  const waktu = waktuWib(data.tanggal, data.jam);
  const minJam = pengaturan['booking.min_jam_sebelum'];
  if (waktu <= sekarang) throw HttpError.conflict('Jam booking sudah lewat');
  if (!idStaf && waktu.getTime() - sekarang.getTime() < minJam * 3_600_000) {
    throw HttpError.conflict(`Booking paling lambat ${minJam} jam sebelumnya`);
  }

  let booking;
  try {
    booking = await db.transaction(async (trx) => {
      // Satu kunci per tanggal: pemeriksaan kuota dan nomor HP tidak bisa diserobot booking lain yang bersamaan
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`booking:${data.tanggal}`]);

      if ((await hitungKuotaTerpakai(trx, data.tanggal)) >= pengaturan['booking.maks_per_hari']) {
        throw HttpError.conflict(PESAN.kuotaPenuh);
      }
      const ganda = await trx('bookings')
        .where({ no_hp: data.no_hp, status: 'aktif' })
        .whereRaw(`${TANGGAL_BOOKING} = ?`, [data.tanggal])
        .first();
      if (ganda) throw HttpError.conflict(`Nomor ini sudah punya booking di tanggal tersebut (${ganda.kode})`);

      const [baru] = await trx('bookings')
        .insert({
          kode: await buatKodeUnik(trx),
          token: crypto.randomBytes(24).toString('base64url'),
          nama: data.nama,
          no_hp: data.no_hp,
          jumlah_orang: data.jumlah_orang,
          waktu_booking: waktu,
          catatan: data.catatan || null,
          dibuat_oleh: idStaf,
        })
        .returning('*');
      return baru;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'bookings_no_hp_aktif_per_hari_unique') {
      throw HttpError.conflict('Nomor ini sudah punya booking di tanggal tersebut');
    }
    throw err;
  }

  kabarkan('baru', booking, pengaturan);
  const { no_hp: _hp, catatan: _c, bisa_dibatalkan: _b, ...hasil } = bentukPublik(booking, pengaturan);
  return idStaf ? bentukStaf(booking, pengaturan) : hasil;
};

const cariDenganToken = async (token, koneksi = db) => {
  if (!POLA_TOKEN.test(token)) return null;
  return koneksi('bookings').where({ token }).first();
};

/** GET /public/bookings/:token */
export const lihatBookingPublik = async (token) => {
  const booking = await cariDenganToken(token);
  if (!booking) throw HttpError.notFound(PESAN.tidakDitemukan);
  const { token: _t, link_booking: _l, ...hasil } = bentukPublik(booking, await bacaPengaturanBooking());
  return hasil;
};

/** Batalkan satu booking aktif (oleh pelanggan atau staf) */
const batalkan = async (cari) => {
  const booking = await db.transaction(async (trx) => {
    const b = await cari(trx);
    if (!b) throw HttpError.notFound(PESAN.tidakDitemukan);
    if (b.status !== 'aktif') throw HttpError.conflict(PESAN.tidakAktif);
    const [hasil] = await trx('bookings')
      .where({ id: b.id })
      .update({ status: 'dibatalkan', waktu_batal: trx.fn.now() })
      .returning('*');
    return hasil;
  });
  const pengaturan = await bacaPengaturanBooking();
  kabarkan('dibatalkan', booking, pengaturan);
  return { booking, pengaturan };
};

/** PATCH /public/bookings/:token/cancel (kuota kembali) */
export const batalkanBookingPublik = async (token) => {
  const { booking, pengaturan } = await batalkan(async (trx) => {
    const b = await cariDenganToken(token, trx);
    return b ? trx('bookings').where({ id: b.id }).forUpdate().first() : null;
  });
  const { token: _t, link_booking: _l, ...hasil } = bentukPublik(booking, pengaturan);
  return hasil;
};

/** PATCH /bookings/:id/status { status: "dibatalkan" } */
export const batalkanBookingStaf = async (id) => {
  const { booking, pengaturan } = await batalkan((trx) => trx('bookings').where({ id }).forUpdate().first());
  return bentukStaf(booking, pengaturan);
};

/** GET /bookings?tanggal=&status=&cari=&page=&limit= (bawaan hari ini, urut jam datang) */
export const daftarBookingStaf = async ({ tanggal = tanggalWib(), status, cari, page = 1, limit = 20 }) => {
  const pengaturan = await bacaPengaturanBooking();
  const kueri = db('bookings')
    .whereRaw(`${TANGGAL_BOOKING} = ?`, [tanggal])
    .modify((q) => {
      if (status) q.where({ status });
      if (cari) {
        const angka = cari.replace(/\D/g, '').replace(/^0/, '');
        q.where((w) => {
          w.whereILike('kode', `%${cari}%`).orWhereILike('nama', `%${cari}%`);
          if (angka.length >= 3) w.orWhere('no_hp', 'like', `%${angka}%`);
        });
      }
    });

  const [{ total }] = await kueri.clone().count('* as total');
  const items = await kueri
    .clone()
    .orderBy([{ column: 'waktu_booking' }, { column: 'id' }])
    .limit(limit)
    .offset((page - 1) * limit);

  const perStatus = await db('bookings')
    .whereRaw(`${TANGGAL_BOOKING} = ?`, [tanggal])
    .groupBy('status')
    .select('status')
    .count('* as jumlah');
  const jumlah = Object.fromEntries(perStatus.map((r) => [r.status, Number(r.jumlah)]));

  return {
    items: items.map((b) => bentukStaf(b, pengaturan)),
    meta: { page, limit, total: Number(total) },
    ringkasan: {
      tanggal,
      aktif: jumlah.aktif ?? 0,
      hadir: jumlah.hadir ?? 0,
      kuota_terpakai: (jumlah.aktif ?? 0) + (jumlah.hadir ?? 0),
      kuota_maks: pengaturan['booking.maks_per_hari'],
    },
  };
};

/**
 * Pengecek berkala (tiap 1 menit): booking `aktif` yang lewat jam booking + toleransi -> `batal_otomatis`.
 * Mengembalikan daftar booking yang dibatalkan.
 */
export const batalkanBookingTerlambat = async () => {
  const pengaturan = await bacaPengaturanBooking();
  const batal = await db('bookings')
    .where({ status: 'aktif' })
    .whereRaw('waktu_booking + make_interval(mins => ?) < now()', [pengaturan['booking.toleransi_telat_menit']])
    .update({ status: 'batal_otomatis', waktu_batal: db.fn.now() })
    .returning('*');
  for (const b of batal) kabarkan('batal_otomatis', b, pengaturan);
  return batal;
};

/**
 * Dipakai POST /queue dan POST /sessions saat tamu booking datang (di dalam transaksinya).
 * Booking harus aktif, untuk HARI INI, dan belum lewat toleransi (walau pengecek berkala belum jalan).
 */
export const periksaBookingBisaHadir = (booking, toleransiMenit, sekarang = new Date()) => {
  if (booking.status === 'batal_otomatis') {
    throw HttpError.conflict('Booking sudah dibatalkan otomatis karena terlambat');
  }
  if (booking.status !== 'aktif') throw HttpError.conflict(PESAN.tidakAktif);
  if (tanggalWib(booking.waktu_booking) !== tanggalWib(sekarang)) {
    throw HttpError.conflict('Booking ini untuk tanggal lain');
  }
  if (sekarang.getTime() > new Date(booking.waktu_booking).getTime() + toleransiMenit * 60_000) {
    throw HttpError.conflict('Booking sudah dibatalkan otomatis karena terlambat');
  }
};

export const toleransiTelatMenit = async (koneksi = db) =>
  (await bacaPengaturanBooking(koneksi))['booking.toleransi_telat_menit'];
