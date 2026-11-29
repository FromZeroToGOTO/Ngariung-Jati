/**
 * Waiting list (tabel `queue_entries`, kontrak API kelompok C): sisi pelanggan dan sisi penerima tamu.
 *
 * Aturan yang dijaga di sini:
 *   - Daftar hanya saat restoran buka (settings restoran.jam_buka / jam_tutup, WIB), juga lewat staf.
 *   - Satu nomor HP hanya satu antrean aktif (dicek di kode; unique index database sebagai pengaman).
 *   - Nomor antrean harian A001, A002, ...: dibuat di dalam transaksi dengan advisory lock, jadi
 *     pendaftaran yang datang bersamaan tidak mendapat nomor sama dan tidak lolos cek nomor HP ganda.
 *   - Posisi TIDAK disimpan, dihitung saat diminta: hanya yang `menunggu`, WALK-IN DULU lalu booking,
 *     masing-masing urut waktu daftar (docs/skema-database.md bagian 3).
 *   - Perubahan status mengikuti tabel "Dari -> Ke" di kontrak (PATCH /queue/:id/status).
 *     `duduk` dan `hadir_sebagian` hanya lewat POST /sessions (lihat kunjungan.service.js).
 *   - Antrean `dipanggil` yang tidak datang dalam `antrean.toleransi_panggil_menit` otomatis `dilewati`
 *     oleh pengecek berkala (lewatiAntreanKedaluwarsa).
 *   - Antrean dilewati atau dibatalkan (oleh staf, pelanggan, atau pengecek) -> pre-order yang belum dikirim ke
 *     dapur ikut batal di transaksi yang sama (pre-order-antrean.js).
 *   - Setelah data berubah (transaksi selesai), kabar real-time dikirim:
 *       antrean:berubah -> room reception (penerima tamu)
 *       antrean:status  -> room antrean:<id> setiap pelanggan yang posisinya/estimasinya bisa berubah
 */
import crypto from 'node:crypto';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { samarkanNomorHp } from '../utils/nomor-hp.js';
import { bacaPengaturan } from './settings.service.js';
import { bacaKeadaanRestoran, hitungEstimasi } from './estimasi-tunggu.service.js';
import { alasanTolakKedatangan, pengaturanBooking } from './aturan-booking.js';
import { bacaPreOrder, batalkanPreOrderMenunggu, ringkasPreOrderMenunggu } from './pre-order-antrean.js';
import { emitTo, roomAntrean, ROOM_STAF } from '../realtime/socket.js';

export const STATUS_AKTIF = ['menunggu', 'dipanggil', 'hadir_sebagian'];
const STATUS_BISA_DIBATALKAN = ['menunggu', 'dipanggil'];
/** Pre-order hanya selama masih antre (kontrak G) */
export const STATUS_BISA_PRE_ORDER = ['menunggu', 'dipanggil'];

/** PATCH /queue/:id/status: status sekarang -> status yang boleh dituju (kontrak C) */
const TRANSISI = {
  menunggu: ['dipanggil', 'batal'],
  dipanggil: ['menunggu', 'dilewati', 'batal'],
  hadir_sebagian: ['duduk'],
};

/** Tanggal hari ini menurut WIB (sama dengan bawaan kolom queue_entries.tanggal) */
export const TANGGAL_HARI_INI = "(now() AT TIME ZONE 'Asia/Jakarta')::date";

/** Token publik selalu acak base64url 16-100 karakter (sama dengan pemeriksaan di realtime/socket.js) */
const POLA_TOKEN = /^[A-Za-z0-9_-]{16,100}$/;

/** Dipakai kalau tabel settings belum diisi (misalnya database tes tanpa seed) */
const PENGATURAN_BAWAAN = {
  'restoran.jam_buka': '09:00',
  'restoran.jam_tutup': '18:00',
  'restoran.wa_outlet': '628138935935',
  'antrean.toleransi_panggil_menit': 5,
};

/** Urutan antrean menunggu: walk-in dulu (false < true), lalu waktu daftar, lalu id */
const URUTAN = "ORDER BY (sumber = 'booking'), waktu_daftar, id";

/** Kabar real-time dihitung paling banyak sekian antrean sekaligus (tiap antrean butuh estimasi AI) */
const KABAR_SEKALIGUS = 10;

/** 37 -> "A037" */
export const formatNomorAntrean = (nomor) => `A${String(nomor).padStart(3, '0')}`;

export const buatToken = () => crypto.randomBytes(24).toString('base64url');

export const bacaPengaturanAntrean = async (koneksi = db) => ({
  ...PENGATURAN_BAWAAN,
  ...(await bacaPengaturan(koneksi)),
});

/** Jam sekarang di WIB, format "HH:MM" (bisa dibandingkan sebagai teks dengan jam di settings) */
export const jamSekarangWib = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date());

const linkWa = (nomorHp, pesan) => `https://wa.me/${nomorHp}?text=${encodeURIComponent(pesan)}`;

/**
 * Antrean `menunggu` pada satu tanggal, lengkap dengan jumlah grup dan orang di depannya.
 * Satu kueri untuk semua (dipakai halaman pelanggan, GET /queue, dan kabar real-time).
 * Tanggal diambil dari antrean acuan (idAcuan) atau hari ini (WIB) kalau idAcuan kosong.
 */
const bacaUrutanMenunggu = async (koneksi, idAcuan = null) => {
  const tanggal = idAcuan ? '(SELECT tanggal FROM queue_entries WHERE id = ?)' : TANGGAL_HARI_INI;
  const { rows } = await koneksi.raw(
    `SELECT id, jumlah_orang,
            (row_number() OVER (${URUTAN}))::int - 1 AS grup_di_depan,
            coalesce(sum(jumlah_orang) OVER (${URUTAN} ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)::int
              AS orang_di_depan
       FROM queue_entries
      WHERE status = 'menunggu' AND tanggal = ${tanggal}`,
    idAcuan ? [idAcuan] : [],
  );
  return rows;
};

const batasDatang = (entri, pengaturan) =>
  entri.status === 'dipanggil' && entri.waktu_dipanggil
    ? new Date(
        new Date(entri.waktu_dipanggil).getTime() + pengaturan['antrean.toleransi_panggil_menit'] * 60_000,
      )
    : null;

/** Isi event antrean:status (kontrak "Daftar event") */
const isiStatus = (entri, urutan, estimasi, pengaturan) => ({
  status: entri.status,
  posisi: urutan ? urutan.grup_di_depan + 1 : null,
  antrean_di_depan: urutan ? urutan.grup_di_depan : null,
  estimasi_min: estimasi ? estimasi.estimasi_min : null,
  estimasi_max: estimasi ? estimasi.estimasi_max : null,
  batas_datang: batasDatang(entri, pengaturan)?.toISOString() ?? null,
});

/**
 * Bentuk satu antrean untuk penerima tamu (item GET /queue dan isi event antrean:berubah).
 * Token pelanggan TIDAK pernah dikirim ke staf (kontrak "Aturan isi data").
 */
const bentukStaf = (entri, { posisi = null, pengaturan = PENGATURAN_BAWAAN, sekarang = Date.now() } = {}) => {
  const nomor = formatNomorAntrean(entri.nomor);
  const batas = batasDatang(entri, pengaturan);
  return {
    id: entri.id,
    nomor,
    nama: entri.nama,
    no_hp: entri.no_hp,
    jumlah_orang: entri.jumlah_orang,
    jumlah_hadir: entri.jumlah_hadir,
    sumber: entri.sumber,
    booking_id: entri.booking_id,
    status: entri.status,
    posisi,
    waktu_daftar: entri.waktu_daftar,
    waktu_dipanggil: entri.waktu_dipanggil,
    ...(entri.status === 'menunggu' && {
      menunggu_menit: Math.max(0, Math.floor((sekarang - new Date(entri.waktu_daftar).getTime()) / 60_000)),
    }),
    ...(batas && { sisa_detik_toleransi: Math.max(0, Math.ceil((batas.getTime() - sekarang) / 1000)) }),
    link_wa_pelanggan: linkWa(
      entri.no_hp,
      entri.status === 'dipanggil'
        ? `Halo ${entri.nama}, antrean ${nomor} silakan masuk`
        : `Halo ${entri.nama}, ini dari Warung Pengkolan Jati tentang antrean ${nomor}`,
    ),
  };
};

/** Jalankan tugas untuk setiap item, paling banyak `sekaligus` berjalan bersamaan */
const untukSetiap = async (daftar, sekaligus, tugas) => {
  for (let i = 0; i < daftar.length; i += sekaligus) {
    await Promise.all(daftar.slice(i, i + sekaligus).map(tugas));
  }
};

/** Posisi + estimasi satu antrean yang sedang menunggu */
const hitungPosisiDanEstimasi = async (entri) => {
  if (entri.status !== 'menunggu') return { urutan: null, estimasi: null };
  const urutan = (await bacaUrutanMenunggu(db, entri.id)).find((u) => u.id === entri.id) ?? null;
  if (!urutan) return { urutan: null, estimasi: null };
  const keadaan = await bacaKeadaanRestoran();
  const estimasi = await hitungEstimasi({
    keadaan,
    grupDiDepan: urutan.grup_di_depan,
    orangDiDepan: urutan.orang_di_depan,
    jumlahOrang: entri.jumlah_orang,
  });
  return { urutan, estimasi };
};

/**
 * Kirim kabar setelah antrean berubah. Dipanggil SETELAH transaksi selesai dan tidak pernah melempar
 * error (kabar gagal tidak boleh membatalkan perubahan yang sudah tersimpan; REST tetap sumber kebenaran).
 * `hanyaStaf`: hanya penerima tamu yang dikabari, untuk perubahan yang tidak menggeser posisi siapa pun
 * (pre-order disimpan/dibatalkan), jadi estimasi semua pelanggan tidak perlu dihitung ulang.
 */
export const kabarkanPerubahanAntrean = async (aksi, entri, { hanyaStaf = false } = {}) => {
  try {
    const pengaturan = await bacaPengaturanAntrean();
    const urutan = await bacaUrutanMenunggu(db, entri.id);

    // Posisi ikut dikirim (review 27 Nov: dulu selalu null sampai layar dimuat ulang). `urutan` = posisi terbaru
    // SEMUA yang menunggu, karena satu perubahan (batal, dipanggil) menggeser posisi semua yang di belakangnya
    const posisi = urutan.find((u) => u.id === entri.id);
    emitTo(ROOM_STAF.penerima_tamu, 'antrean:berubah', {
      aksi,
      antrean: bentukStaf(entri, { pengaturan, posisi: posisi ? posisi.grup_di_depan + 1 : null }),
      urutan: urutan.map((u) => ({ id: u.id, posisi: u.grup_di_depan + 1 })),
    });
    if (hanyaStaf) return;

    // Antrean yang berubah tapi sudah tidak menunggu (dipanggil, batal, dilewati, duduk) tetap diberi tahu
    if (!urutan.some((u) => u.id === entri.id)) {
      emitTo(roomAntrean(entri.id), 'antrean:status', isiStatus(entri, null, null, pengaturan));
    }
    if (urutan.length === 0) return;

    // Semua yang menunggu: posisi dan estimasinya bisa bergeser
    const keadaan = await bacaKeadaanRestoran();
    await untukSetiap(urutan, KABAR_SEKALIGUS, async (u) => {
      const estimasi = await hitungEstimasi({
        keadaan,
        grupDiDepan: u.grup_di_depan,
        orangDiDepan: u.orang_di_depan,
        jumlahOrang: u.jumlah_orang,
      });
      emitTo(roomAntrean(u.id), 'antrean:status', isiStatus({ status: 'menunggu' }, u, estimasi, pengaturan));
    });
  } catch (err) {
    if (!env.isTest) console.error('[antrean] gagal mengirim kabar real-time', err);
  }
};

const tolakNomorGanda = (nomor) =>
  HttpError.conflict(`Nomor ini masih punya antrean aktif (${formatNomorAntrean(nomor)})`);

/**
 * Buat satu antrean baru (dipakai POST /public/queue dan POST /queue).
 * data: { nama, no_hp (sudah 62...), jumlah_orang, booking_id?, didaftarkan_oleh? }
 * Mengembalikan { entri, booking } — booking terisi kalau antrean berasal dari booking.
 */
const buatAntrean = async (data) => {
  try {
    return await db.transaction(async (trx) => {
      const pengaturan = await bacaPengaturanAntrean(trx);
      const jam = jamSekarangWib();
      if (!(pengaturan['restoran.jam_buka'] <= jam && jam < pengaturan['restoran.jam_tutup'])) {
        throw HttpError.conflict(`Restoran sedang tutup, buka pukul ${pengaturan['restoran.jam_buka']}`);
      }

      // Satu pendaftaran pada satu waktu: nomor berikutnya dan cek nomor HP ganda jadi aman
      await trx.raw("SELECT pg_advisory_xact_lock(hashtext('queue_entries.nomor'))");

      // Tamu booking yang mejanya belum siap: nama, HP, dan jumlah orang diambil dari booking
      let booking = null;
      let isi = { nama: data.nama, no_hp: data.no_hp, jumlah_orang: data.jumlah_orang, sumber: 'walk_in' };
      if (data.booking_id) {
        booking = await trx('bookings').where({ id: data.booking_id }).forUpdate().first();
        if (!booking) throw HttpError.notFound('Booking tidak ditemukan');
        if (booking.status === 'batal_otomatis') {
          throw HttpError.conflict('Booking sudah dibatalkan otomatis karena terlambat');
        }
        if (booking.status !== 'aktif') throw HttpError.conflict('Booking ini sudah tidak aktif');
        // Lewat toleransi telat, atau booking untuk hari lain
        const tolak = alasanTolakKedatangan({ booking, sekarang: new Date(), atur: pengaturanBooking(pengaturan) });
        if (tolak) throw HttpError.conflict(tolak);
        isi = { nama: booking.nama, no_hp: booking.no_hp, jumlah_orang: booking.jumlah_orang, sumber: 'booking' };
      }

      const aktif = await trx('queue_entries').where({ no_hp: isi.no_hp }).whereIn('status', STATUS_AKTIF).first('nomor');
      if (aktif) throw tolakNomorGanda(aktif.nomor);

      const [entri] = await trx('queue_entries')
        .insert({
          ...isi,
          tanggal: trx.raw(TANGGAL_HARI_INI),
          nomor: trx.raw(
            `(SELECT coalesce(max(nomor), 0) + 1 FROM queue_entries WHERE tanggal = ${TANGGAL_HARI_INI})`,
          ),
          booking_id: booking?.id ?? null,
          didaftarkan_oleh: data.didaftarkan_oleh ?? null,
          token: buatToken(),
        })
        .returning('*');

      // Kontrak D: booking jadi `hadir` saat masuk antrean
      if (booking) {
        [booking] = await trx('bookings')
          .where({ id: booking.id })
          .update({ status: 'hadir', waktu_hadir: trx.fn.now() })
          .returning('*');
      }
      return { entri, booking };
    });
  } catch (err) {
    // Pengaman terakhir: unique index nomor HP aktif
    if (err.code === '23505' && err.constraint === 'queue_entries_no_hp_aktif_unique') {
      const aktif = await db('queue_entries')
        .where({ no_hp: data.no_hp ?? null })
        .whereIn('status', STATUS_AKTIF)
        .first('nomor');
      throw aktif ? tolakNomorGanda(aktif.nomor) : HttpError.conflict('Nomor ini masih punya antrean aktif');
    }
    // Satu booking paling banyak sekali masuk antrean
    if (err.code === '23505' && err.constraint === 'queue_entries_booking_id_unique') {
      throw HttpError.conflict('Booking ini sudah masuk antrean');
    }
    throw err;
  }
};

/** Setelah antrean baru dibuat: simpan estimasi saat daftar (untuk ukur akurasi model) + kabar real-time */
const selesaikanPendaftaran = async ({ entri, booking }) => {
  const { urutan, estimasi } = await hitungPosisiDanEstimasi(entri);
  if (estimasi) {
    await db('queue_entries').where({ id: entri.id }).update({
      estimasi_menit: estimasi.estimasi_menit,
      estimasi_min: estimasi.estimasi_min,
      estimasi_max: estimasi.estimasi_max,
    });
  }
  if (booking) emitTo(ROOM_STAF.penerima_tamu, 'booking:berubah', { aksi: 'hadir', booking: { id: booking.id, kode: booking.kode, status: booking.status } });
  const kabar = kabarkanPerubahanAntrean('daftar', entri);
  return { urutan, estimasi, kabar };
};

/**
 * POST /public/queue: pelanggan mendaftar sendiri (lewat QR di pintu masuk).
 * Masukan sudah divalidasi dan no_hp sudah dirapikan ke 62... oleh route.
 * Mengembalikan { hasil, kabar } — kabar adalah Promise pengiriman real-time (ditunggu oleh tes).
 */
export const daftarAntreanPublik = async ({ nama, no_hp: noHp, jumlah_orang: jumlahOrang }) => {
  const dibuat = await buatAntrean({ nama, no_hp: noHp, jumlah_orang: jumlahOrang });
  const { entri } = dibuat;
  const { urutan, estimasi, kabar } = await selesaikanPendaftaran(dibuat);
  return {
    hasil: {
      nomor: formatNomorAntrean(entri.nomor),
      nama: entri.nama,
      jumlah_orang: entri.jumlah_orang,
      status: entri.status,
      posisi: urutan ? urutan.grup_di_depan + 1 : null,
      estimasi_min: estimasi?.estimasi_min ?? null,
      estimasi_max: estimasi?.estimasi_max ?? null,
      token: entri.token,
      link_status: `/antrean/${entri.token}`,
    },
    kabar,
  };
};

/**
 * POST /queue: penerima tamu mendaftarkan antrean (pengganti form kertas), atau tamu booking yang
 * mejanya belum siap (booking_id -> sumber booking, antre di bawah walk-in). Tanpa batas 429.
 * Jawaban sama dengan POST /public/queue, ditambah id (staf memakai id untuk aksi berikutnya).
 * Token & link_status tetap dikirim: penerima tamu bisa membagikan link status ke pelanggan lewat WA.
 */
export const daftarAntreanStaf = async (data, idStaf) => {
  const dibuat = await buatAntrean({ ...data, didaftarkan_oleh: idStaf });
  const { entri } = dibuat;
  const { urutan, estimasi, kabar } = await selesaikanPendaftaran(dibuat);
  return {
    hasil: {
      id: entri.id,
      nomor: formatNomorAntrean(entri.nomor),
      nama: entri.nama,
      no_hp: entri.no_hp,
      jumlah_orang: entri.jumlah_orang,
      sumber: entri.sumber,
      status: entri.status,
      posisi: urutan ? urutan.grup_di_depan + 1 : null,
      estimasi_min: estimasi?.estimasi_min ?? null,
      estimasi_max: estimasi?.estimasi_max ?? null,
      token: entri.token,
      link_status: `/antrean/${entri.token}`,
    },
    kabar,
  };
};

/**
 * GET /queue (penerima tamu): semua antrean AKTIF hari ini, tidak dibagi per halaman.
 * Urutan tampil: dipanggil (paling lama dulu), hadir sebagian, lalu menunggu sesuai posisi.
 * `pre_order`: ringkasan pre-order yang belum dikirim ke dapur (dikirim saat tamu didudukkan), atau null.
 */
export const daftarAntreanAktif = async () => {
  const [pengaturan, baris, urutan] = await Promise.all([
    bacaPengaturanAntrean(),
    db('queue_entries')
      .whereRaw(`tanggal = ${TANGGAL_HARI_INI}`)
      .whereIn('status', STATUS_AKTIF)
      .select('*'),
    bacaUrutanMenunggu(db),
  ]);
  const preOrder = await ringkasPreOrderMenunggu(baris.map((e) => e.id));

  const posisi = new Map(urutan.map((u) => [u.id, u.grup_di_depan + 1]));
  const sekarang = Date.now();
  const peringkatStatus = { dipanggil: 0, hadir_sebagian: 1, menunggu: 2 };
  const kunciUrut = (e) => [
    peringkatStatus[e.status],
    e.status === 'dipanggil' ? new Date(e.waktu_dipanggil).getTime() : 0,
    e.status === 'hadir_sebagian' ? new Date(e.waktu_duduk).getTime() : 0,
    posisi.get(e.id) ?? 0,
  ];
  baris.sort((a, b) => {
    const ka = kunciUrut(a);
    const kb = kunciUrut(b);
    for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  });

  const ringkasan = { menunggu: 0, dipanggil: 0, hadir_sebagian: 0, total_orang_menunggu: 0 };
  for (const e of baris) {
    ringkasan[e.status] += 1;
    if (e.status === 'menunggu') ringkasan.total_orang_menunggu += e.jumlah_orang;
  }

  return {
    items: baris.map((e) => ({
      ...bentukStaf(e, { posisi: posisi.get(e.id) ?? null, pengaturan, sekarang }),
      pre_order: preOrder.get(e.id) ?? null,
    })),
    ringkasan,
  };
};

/** GET /queue?status=semua&tanggal=YYYY-MM-DD: riwayat satu tanggal, dibagi per halaman */
export const riwayatAntrean = async ({ tanggal, page, limit }) => {
  const pengaturan = await bacaPengaturanAntrean();
  const dasar = db('queue_entries').where({ tanggal });
  const [{ total }] = await dasar.clone().count('* as total');
  const baris = await dasar
    .clone()
    .orderBy('nomor')
    .limit(limit)
    .offset((page - 1) * limit)
    .select('*');
  return {
    items: baris.map((e) => bentukStaf(e, { pengaturan })),
    meta: { page, limit, total },
  };
};

/**
 * PATCH /queue/:id/status (penerima tamu).
 * Mengembalikan { hasil, kabar }.
 */
export const ubahStatusAntrean = async (id, statusBaru) => {
  if (statusBaru === 'duduk') {
    // `duduk` dari menunggu/dipanggil hanya lewat POST /sessions (pilih meja); dari hadir_sebagian boleh
    const sekarang = await db('queue_entries').where({ id }).first('status');
    if (sekarang && ['menunggu', 'dipanggil'].includes(sekarang.status)) {
      throw HttpError.badRequest('Antrean didudukkan lewat pemilihan meja (POST /sessions), bukan ubah status');
    }
  }

  const entri = await db.transaction(async (trx) => {
    const lama = await trx('queue_entries').where({ id }).forUpdate().first();
    if (!lama) throw HttpError.notFound('Antrean tidak ditemukan');

    if (!(TRANSISI[lama.status] ?? []).includes(statusBaru)) {
      throw HttpError.conflict(`Status tidak bisa diubah dari ${lama.status} ke ${statusBaru}`);
    }

    const ubahan = { status: statusBaru };
    if (statusBaru === 'dipanggil') ubahan.waktu_dipanggil = trx.fn.now();
    if (statusBaru === 'menunggu') ubahan.waktu_dipanggil = null; // batal memanggil (salah tekan)
    if (['dilewati', 'batal'].includes(statusBaru)) ubahan.waktu_selesai = trx.fn.now();
    if (statusBaru === 'duduk') ubahan.jumlah_hadir = null; // sisa grup sudah datang: semua hadir

    const [baru] = await trx('queue_entries').where({ id }).update(ubahan).returning('*');
    // Tamu tidak jadi makan: pre-order yang belum dikirim ke dapur ikut batal (kontrak G)
    if (statusBaru === 'dilewati') await batalkanPreOrderMenunggu(trx, [id], 'Antrean dilewati');
    if (statusBaru === 'batal') await batalkanPreOrderMenunggu(trx, [id], 'Antrean dibatalkan');
    return baru;
  });

  const aksi = statusBaru === 'menunggu' ? 'batal_panggil' : statusBaru;
  const kabar = kabarkanPerubahanAntrean(aksi, entri);
  const pengaturan = await bacaPengaturanAntrean();
  return { hasil: bentukStaf(entri, { pengaturan }), kabar };
};

/**
 * Pengecek berkala (kontrak "Pengecek berkala": tiap 30 detik):
 * `dipanggil` lebih lama dari antrean.toleransi_panggil_menit -> `dilewati` (final).
 * Mengembalikan daftar antrean yang dilewati (untuk tes).
 */
export const lewatiAntreanKedaluwarsa = async () => {
  const pengaturan = await bacaPengaturanAntrean();
  const menit = Number(pengaturan['antrean.toleransi_panggil_menit']) || PENGATURAN_BAWAAN['antrean.toleransi_panggil_menit'];

  const dilewati = await db.transaction(async (trx) => {
    const baris = await trx('queue_entries')
      .where({ status: 'dipanggil' })
      .whereRaw("waktu_dipanggil + make_interval(mins => ?) <= now()", [menit])
      .update({ status: 'dilewati', waktu_selesai: trx.fn.now() })
      .returning('*');
    // Pre-order yang belum dikirim ke dapur ikut batal (kontrak "Pengecek berkala")
    await batalkanPreOrderMenunggu(
      trx,
      baris.map((e) => e.id),
      'Antrean dilewati',
    );
    return baris;
  });

  // Kabar dikirim satu per satu supaya urutan posisi yang diterima pelanggan tidak saling menimpa
  for (const entri of dilewati) await kabarkanPerubahanAntrean('dilewati', entri);
  return dilewati;
};

/**
 * Pengecek berkala (tiap 5 menit): antrean dari HARI SEBELUMNYA yang masih aktif ditutup (review 27 Nov).
 * Tanpa ini antrean yang tidak datang sampai restoran tutup tetap aktif selamanya, dan karena satu nomor HP
 * hanya boleh punya satu antrean aktif (unique index), pelanggan itu ditolak saat mendaftar keesokan harinya.
 *   menunggu       -> batal      (restoran sudah tutup)
 *   dipanggil      -> dilewati   (dipanggil tapi tidak datang)
 *   hadir_sebagian -> duduk      (sebagian rombongan sudah duduk; jumlah_hadir dibiarkan sebagai catatan)
 * Pre-order yang belum dikirim ke dapur ikut batal. Antrean hari ini tidak disentuh.
 * Tidak mengirim kabar real-time (antrean kemarin sudah tidak tampil di layar hari ini).
 * Mengembalikan daftar antrean yang ditutup (untuk tes).
 */
export const tutupAntreanHariSebelumnya = async () =>
  db.transaction(async (trx) => {
    const kemarin = (q) => q.whereRaw(`tanggal < ${TANGGAL_HARI_INI}`);
    const ubah = (dari, ke, ubahan = {}) =>
      trx('queue_entries')
        .where({ status: dari })
        .modify(kemarin)
        .update({ status: ke, ...ubahan })
        .returning(['id', 'nomor', 'tanggal', 'status']);

    const ditutup = [
      ...(await ubah('menunggu', 'batal', { waktu_selesai: trx.fn.now() })),
      ...(await ubah('dipanggil', 'dilewati', { waktu_selesai: trx.fn.now() })),
      ...(await ubah('hadir_sebagian', 'duduk')),
    ];
    await batalkanPreOrderMenunggu(
      trx,
      ditutup.map((e) => e.id),
      'Antrean ditutup karena hari sudah berganti',
    );
    if (ditutup.length > 0 && !env.isTest) console.info(`[antrean] ${ditutup.length} antrean hari sebelumnya ditutup`);
    return ditutup;
  });

const cariDenganToken = async (token) => {
  if (typeof token !== 'string' || !POLA_TOKEN.test(token)) return null;
  return db('queue_entries').where({ token }).first();
};

/** GET /public/queue/:token: status, posisi, dan estimasi (dihitung saat diminta) */
export const lihatAntreanPublik = async (token) => {
  const entri = await cariDenganToken(token);
  if (!entri) throw HttpError.notFound('Antrean tidak ditemukan');

  const pengaturan = await bacaPengaturanAntrean();
  const [{ urutan, estimasi }, preOrder] = await Promise.all([hitungPosisiDanEstimasi(entri), bacaPreOrder(entri.id)]);
  const nomor = formatNomorAntrean(entri.nomor);

  return {
    nomor,
    nama: entri.nama,
    no_hp: samarkanNomorHp(entri.no_hp),
    jumlah_orang: entri.jumlah_orang,
    ...isiStatus(entri, urutan, estimasi, pengaturan),
    waktu_daftar: entri.waktu_daftar,
    link_wa_outlet: linkWa(pengaturan['restoran.wa_outlet'], `Halo, saya antrean ${nomor}`),
    // Pre-order (pesan dulu sambil menunggu): hanya selama masih antre; dikirim ke dapur setelah duduk
    bisa_pre_order: STATUS_BISA_PRE_ORDER.includes(entri.status),
    pre_order: preOrder,
  };
};

/** PATCH /public/queue/:token/cancel: pelanggan membatalkan antreannya sendiri (pre-order ikut batal) */
export const batalkanAntreanPublik = async (token) => {
  const entri = await cariDenganToken(token);
  if (!entri) throw HttpError.notFound('Antrean tidak ditemukan');

  const batal = await db.transaction(async (trx) => {
    const [baris] = await trx('queue_entries')
      .where({ id: entri.id })
      .whereIn('status', STATUS_BISA_DIBATALKAN)
      .update({ status: 'batal', waktu_selesai: trx.fn.now() })
      .returning('*');
    if (baris) await batalkanPreOrderMenunggu(trx, [baris.id], 'Antrean dibatalkan');
    return baris;
  });
  if (!batal) throw HttpError.conflict('Antrean ini sudah tidak aktif');

  const kabar = kabarkanPerubahanAntrean('batal', batal);
  return { hasil: { nomor: formatNomorAntrean(batal.nomor), status: batal.status }, kabar };
};
