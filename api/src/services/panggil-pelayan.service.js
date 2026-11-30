/**
 * Panggil pelayan dari HP meja (docs/kontrak-api.md, 30 Nov 2026):
 *   POST  /public/sessions/:token/call-waiter     tamu memanggil (F)
 *   PATCH /sessions/:id/call-waiter/handled       waiters menandai sudah didatangi (B)
 *   GET   /waiter-calls?tanggal=                  riwayat panggilan satu hari (waiters, manager)
 *
 * Satu panggilan = satu baris `waiter_calls` (migration 009). "Sudah didatangi" mengisi `waktu_ditangani` dan
 * `ditangani_oleh`, barisnya tidak dihapus, jadi tabel itu sekaligus riwayat. Panggilan TERBUKA = belum ditangani;
 * paling banyak satu per kunjungan (unique index parsial).
 *
 * Panggilan yang masih terbuka tidak diulang: menekan lagi tidak mengirim kabar baru, supaya waiters tidak
 * dibanjiri. Kabar real-time dikirim setelah perubahan tersimpan (REST = sumber kebenaran).
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { hariIniWib } from '../utils/tanggal.js';
import { emitTo, roomKunjungan, ROOM_STAF } from '../realtime/socket.js';
import { bacaNomorMejaKunjungan } from './kunjungan.service.js';
import { tokenSah } from './pesanan.service.js';
import { bacaPanggilanTerbuka } from './panggilan-terbuka.js';

const TIDAK_DITEMUKAN = 'Kunjungan tidak ditemukan';
const SUDAH_SELESAI = 'Kunjungan sudah selesai';
/** Riwayat satu hari dibatasi supaya jawaban tetap kecil (restoran ini jauh di bawah angka ini per hari) */
export const MAKS_RIWAYAT = 200;

const nomorMeja = async (idKunjungan) => (await bacaNomorMejaKunjungan([idKunjungan])).get(idKunjungan) ?? [];

/**
 * Tamu memanggil pelayan. Mengembalikan { panggil_pelayan, baru }: baru = panggilan baru dibuat (dijawab 201 dan
 * dikabarkan); selain itu panggilan sebelumnya masih terbuka (200, tanpa kabar).
 * Kunjungan dikunci (FOR UPDATE) supaya dua HP yang menekan bersamaan bergiliran, bukan bentrok di unique index.
 */
export const panggilPelayan = async (token) => {
  if (!tokenSah(token)) throw HttpError.notFound(TIDAK_DITEMUKAN);

  const hasil = await db.transaction(async (trx) => {
    const kunjungan = await trx('dining_sessions').where({ token }).forUpdate().first('id', 'status');
    if (!kunjungan) throw HttpError.notFound(TIDAK_DITEMUKAN);
    if (kunjungan.status !== 'aktif') throw HttpError.conflict(SUDAH_SELESAI);

    const terbuka = await bacaPanggilanTerbuka(kunjungan.id, trx);
    if (terbuka) return { id: kunjungan.id, waktu: terbuka, baru: false };
    const [baris] = await trx('waiter_calls').insert({ dining_session_id: kunjungan.id }).returning('waktu_panggil');
    return { id: kunjungan.id, waktu: baris.waktu_panggil, baru: true };
  });

  if (hasil.baru) {
    emitTo([ROOM_STAF.waiters, roomKunjungan(hasil.id)], 'pelayan:dipanggil', {
      id: hasil.id,
      meja: await nomorMeja(hasil.id),
      waktu_panggil: hasil.waktu,
    });
  }
  return { panggil_pelayan: hasil.waktu, baru: hasil.baru };
};

/**
 * Waiters menandai panggilan sudah didatangi: panggilan terbuka diberi waktu dan nama yang menangani. Satu UPDATE
 * bersyarat, jadi kalau dua waiters menekan bersamaan hanya yang pertama tercatat dan mengirim kabar; yang lain
 * tetap dijawab 200.
 */
export const tandaiPanggilanDitangani = async (id, idStaf) => {
  const kunjungan = await db('dining_sessions').where({ id }).first('id', 'status');
  if (!kunjungan) throw HttpError.notFound(TIDAK_DITEMUKAN);
  if (kunjungan.status !== 'aktif') throw HttpError.conflict(SUDAH_SELESAI);

  const ditangani = await db('waiter_calls')
    .where({ dining_session_id: id })
    .whereNull('waktu_ditangani')
    .update({ waktu_ditangani: db.fn.now(), ditangani_oleh: idStaf });

  if (ditangani > 0) {
    emitTo([ROOM_STAF.waiters, roomKunjungan(id)], 'pelayan:ditangani', { id, meja: await nomorMeja(id) });
  }
  return { id, panggil_pelayan: null };
};

/**
 * GET /waiter-calls?tanggal= (bawaan hari ini WIB): panggilan yang dibuat pada tanggal itu, terbaru di atas, termasuk
 * yang masih terbuka. lama_menunggu_menit = sampai didatangi, atau sampai sekarang kalau masih terbuka.
 */
export const riwayatPanggilan = async ({ tanggal = hariIniWib() } = {}) => {
  const baris = await db('waiter_calls as w')
    .leftJoin('users as u', 'u.id', 'w.ditangani_oleh')
    .whereRaw("(w.waktu_panggil AT TIME ZONE 'Asia/Jakarta')::date = ?", [tanggal])
    .orderBy([{ column: 'w.waktu_panggil', order: 'desc' }, { column: 'w.id', order: 'desc' }])
    .limit(MAKS_RIWAYAT)
    .select(
      'w.id',
      'w.dining_session_id',
      'w.waktu_panggil',
      'w.waktu_ditangani',
      'u.nama as ditangani_oleh',
      db.raw(
        'greatest(0, floor(extract(epoch FROM (coalesce(w.waktu_ditangani, now()) - w.waktu_panggil)) / 60))::int AS lama_menunggu_menit',
      ),
    );

  const meja = await bacaNomorMejaKunjungan([...new Set(baris.map((b) => b.dining_session_id))]);
  return {
    tanggal,
    items: baris.map((b) => ({
      id: b.id,
      kunjungan_id: b.dining_session_id,
      meja: meja.get(b.dining_session_id) ?? [],
      waktu_panggil: b.waktu_panggil,
      waktu_ditangani: b.waktu_ditangani,
      ditangani_oleh: b.ditangani_oleh ?? null,
      lama_menunggu_menit: b.lama_menunggu_menit,
    })),
  };
};
