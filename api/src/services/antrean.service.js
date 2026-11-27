/**
 * Waiting list (tabel `queue_entries`, kontrak API kelompok C), sisi pelanggan.
 *
 * Aturan yang dijaga di sini:
 *   - Daftar hanya saat restoran buka (settings restoran.jam_buka / jam_tutup, WIB).
 *   - Satu nomor HP hanya satu antrean aktif (dicek di kode; unique index database sebagai pengaman).
 *   - Nomor antrean harian A001, A002, ...: dibuat di dalam transaksi dengan advisory lock, jadi
 *     pendaftaran yang datang bersamaan tidak mendapat nomor sama dan tidak lolos cek nomor HP ganda.
 *   - Posisi TIDAK disimpan, dihitung saat diminta: hanya yang `menunggu`, walk-in dulu lalu booking,
 *     masing-masing urut waktu daftar (docs/skema-database.md bagian 3).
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
import { emitTo, roomAntrean, ROOM_STAF } from '../realtime/socket.js';

export const STATUS_AKTIF = ['menunggu', 'dipanggil', 'hadir_sebagian'];
const STATUS_BISA_DIBATALKAN = ['menunggu', 'dipanggil'];

/** Tanggal hari ini menurut WIB (sama dengan bawaan kolom queue_entries.tanggal) */
const TANGGAL_HARI_INI = "(now() AT TIME ZONE 'Asia/Jakarta')::date";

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

/** 37 -> "A037" */
export const formatNomorAntrean = (nomor) => `A${String(nomor).padStart(3, '0')}`;

const buatToken = () => crypto.randomBytes(24).toString('base64url');

const bacaPengaturanAntrean = async (koneksi = db) => ({ ...PENGATURAN_BAWAAN, ...(await bacaPengaturan(koneksi)) });

/** Jam sekarang di WIB, format "HH:MM" (bisa dibandingkan sebagai teks dengan jam di settings) */
const jamSekarangWib = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date());

/**
 * Semua antrean `menunggu` pada tanggal yang sama dengan antrean acuan, lengkap dengan
 * jumlah grup dan orang di depannya. Satu kueri untuk semua (dipakai juga untuk kabar real-time).
 */
const bacaUrutanMenunggu = async (koneksi, idAcuan) => {
  const { rows } = await koneksi.raw(
    `SELECT id, jumlah_orang,
            (row_number() OVER (${URUTAN}))::int - 1 AS grup_di_depan,
            coalesce(sum(jumlah_orang) OVER (${URUTAN} ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)::int
              AS orang_di_depan
       FROM queue_entries
      WHERE status = 'menunggu'
        AND tanggal = (SELECT tanggal FROM queue_entries WHERE id = ?)`,
    [idAcuan],
  );
  return rows;
};

const batasDatang = (entri, pengaturan) =>
  entri.status === 'dipanggil' && entri.waktu_dipanggil
    ? new Date(
        new Date(entri.waktu_dipanggil).getTime() + pengaturan['antrean.toleransi_panggil_menit'] * 60_000,
      ).toISOString()
    : null;

/** Isi event antrean:status (kontrak "Daftar event") */
const isiStatus = (entri, urutan, estimasi, pengaturan) => ({
  status: entri.status,
  posisi: urutan ? urutan.grup_di_depan + 1 : null,
  antrean_di_depan: urutan ? urutan.grup_di_depan : null,
  estimasi_min: estimasi ? estimasi.estimasi_min : null,
  estimasi_max: estimasi ? estimasi.estimasi_max : null,
  batas_datang: batasDatang(entri, pengaturan),
});

/** Bentuk satu antrean untuk penerima tamu (event antrean:berubah). Token tidak pernah dikirim ke staf */
const bentukStaf = (entri) => ({
  id: entri.id,
  nomor: formatNomorAntrean(entri.nomor),
  nama: entri.nama,
  no_hp: entri.no_hp,
  jumlah_orang: entri.jumlah_orang,
  sumber: entri.sumber,
  status: entri.status,
  waktu_daftar: entri.waktu_daftar,
  waktu_dipanggil: entri.waktu_dipanggil,
});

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
 */
export const kabarkanPerubahanAntrean = async (aksi, entri) => {
  try {
    emitTo(ROOM_STAF.penerima_tamu, 'antrean:berubah', { aksi, antrean: bentukStaf(entri) });

    const pengaturan = await bacaPengaturanAntrean();
    const urutan = await bacaUrutanMenunggu(db, entri.id);

    // Antrean yang berubah tapi sudah tidak menunggu (batal, dipanggil, ...) tetap diberi tahu
    if (!urutan.some((u) => u.id === entri.id)) {
      emitTo(roomAntrean(entri.id), 'antrean:status', isiStatus(entri, null, null, pengaturan));
    }
    if (urutan.length === 0) return;

    // Semua yang menunggu: posisi dan estimasinya bisa bergeser
    const keadaan = await bacaKeadaanRestoran();
    for (const u of urutan) {
      const estimasi = await hitungEstimasi({
        keadaan,
        grupDiDepan: u.grup_di_depan,
        orangDiDepan: u.orang_di_depan,
        jumlahOrang: u.jumlah_orang,
      });
      emitTo(roomAntrean(u.id), 'antrean:status', isiStatus({ status: 'menunggu' }, u, estimasi, pengaturan));
    }
  } catch (err) {
    if (!env.isTest) console.error('[antrean] gagal mengirim kabar real-time', err);
  }
};

const tolakNomorGanda = (nomor) =>
  HttpError.conflict(`Nomor ini masih punya antrean aktif (${formatNomorAntrean(nomor)})`);

/**
 * POST /public/queue: pelanggan mendaftar sendiri (lewat QR di pintu masuk).
 * Masukan sudah divalidasi dan no_hp sudah dirapikan ke 62... oleh route.
 * Mengembalikan { hasil, kabar } — kabar adalah Promise pengiriman real-time (ditunggu oleh tes).
 */
export const daftarAntreanPublik = async ({ nama, no_hp: noHp, jumlah_orang: jumlahOrang }) => {
  let entri;
  try {
    entri = await db.transaction(async (trx) => {
      const pengaturan = await bacaPengaturanAntrean(trx);
      const jam = jamSekarangWib();
      if (!(pengaturan['restoran.jam_buka'] <= jam && jam < pengaturan['restoran.jam_tutup'])) {
        throw HttpError.conflict(`Restoran sedang tutup, buka pukul ${pengaturan['restoran.jam_buka']}`);
      }

      // Satu pendaftaran pada satu waktu: nomor berikutnya dan cek nomor HP ganda jadi aman
      await trx.raw("SELECT pg_advisory_xact_lock(hashtext('queue_entries.nomor'))");

      const aktif = await trx('queue_entries').where({ no_hp: noHp }).whereIn('status', STATUS_AKTIF).first('nomor');
      if (aktif) throw tolakNomorGanda(aktif.nomor);

      const [baru] = await trx('queue_entries')
        .insert({
          tanggal: trx.raw(TANGGAL_HARI_INI),
          nomor: trx.raw(
            `(SELECT coalesce(max(nomor), 0) + 1 FROM queue_entries WHERE tanggal = ${TANGGAL_HARI_INI})`,
          ),
          nama,
          no_hp: noHp,
          jumlah_orang: jumlahOrang,
          token: buatToken(),
        })
        .returning('*');
      return baru;
    });
  } catch (err) {
    // Pengaman terakhir: unique index nomor HP aktif (misalnya didaftarkan staf di saat yang sama)
    if (err.code === '23505' && err.constraint === 'queue_entries_no_hp_aktif_unique') {
      const aktif = await db('queue_entries').where({ no_hp: noHp }).whereIn('status', STATUS_AKTIF).first('nomor');
      throw aktif ? tolakNomorGanda(aktif.nomor) : HttpError.conflict('Nomor ini masih punya antrean aktif');
    }
    throw err;
  }

  // Estimasi saat mendaftar disimpan, untuk mengukur akurasi model (dibandingkan dengan waktu duduk)
  const { urutan, estimasi } = await hitungPosisiDanEstimasi(entri);
  if (estimasi) {
    await db('queue_entries').where({ id: entri.id }).update({
      estimasi_menit: estimasi.estimasi_menit,
      estimasi_min: estimasi.estimasi_min,
      estimasi_max: estimasi.estimasi_max,
    });
  }

  const kabar = kabarkanPerubahanAntrean('daftar', entri);
  const nomor = formatNomorAntrean(entri.nomor);
  return {
    hasil: {
      nomor,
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

const cariDenganToken = async (token) => {
  if (typeof token !== 'string' || !POLA_TOKEN.test(token)) return null;
  return db('queue_entries').where({ token }).first();
};

/** GET /public/queue/:token: status, posisi, dan estimasi (dihitung saat diminta) */
export const lihatAntreanPublik = async (token) => {
  const entri = await cariDenganToken(token);
  if (!entri) throw HttpError.notFound('Antrean tidak ditemukan');

  const pengaturan = await bacaPengaturanAntrean();
  const { urutan, estimasi } = await hitungPosisiDanEstimasi(entri);
  const nomor = formatNomorAntrean(entri.nomor);

  return {
    nomor,
    nama: entri.nama,
    no_hp: samarkanNomorHp(entri.no_hp),
    jumlah_orang: entri.jumlah_orang,
    ...isiStatus(entri, urutan, estimasi, pengaturan),
    waktu_daftar: entri.waktu_daftar,
    link_wa_outlet: `https://wa.me/${pengaturan['restoran.wa_outlet']}?text=${encodeURIComponent(
      `Halo, saya antrean ${nomor}`,
    )}`,
  };
};

/** PATCH /public/queue/:token/cancel: pelanggan membatalkan antreannya sendiri */
export const batalkanAntreanPublik = async (token) => {
  const entri = await cariDenganToken(token);
  if (!entri) throw HttpError.notFound('Antrean tidak ditemukan');

  const [batal] = await db('queue_entries')
    .where({ id: entri.id })
    .whereIn('status', STATUS_BISA_DIBATALKAN)
    .update({ status: 'batal', waktu_selesai: db.fn.now() })
    .returning('*');
  if (!batal) throw HttpError.conflict('Antrean ini sudah tidak aktif');

  const kabar = kabarkanPerubahanAntrean('batal', batal);
  return { hasil: { nomor: formatNomorAntrean(batal.nomor), status: batal.status }, kabar };
};
