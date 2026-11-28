/**
 * Meja (tabel `tables`, kontrak API kelompok B): daftar meja, saran meja, dan ubah status meja.
 *
 * Saran meja (docs/skema-database.md bagian 2), hanya meja `aktif` dan `kosong`:
 *   1. satu meja TERKECIL yang muat (kapasitas >= jumlah orang)
 *   2. tidak ada -> gabung meja di AREA YANG SAMA dengan jumlah meja PALING SEDIKIT (maks 4, sesuai
 *      POST /sessions), kalau sama banyak pilih yang sisa kursinya paling sedikit
 *   3. tetap tidak muat -> waiting list
 * Ini HANYA saran; penerima tamu boleh memilih meja lain.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_STAF } from '../realtime/socket.js';

const MAKS_MEJA_GABUNG = 4;

/** Bentuk satu meja untuk frontend (item GET /tables dan isi event meja:berubah). qr_token tidak dikirim */
export const bentukMeja = (m) => ({
  id: m.id,
  nomor: m.nomor,
  area: m.area,
  kapasitas: m.kapasitas,
  status: m.status,
  gabung_dengan: m.gabung_dengan,
  ...(m.status === 'terisi' && { dining_session_id: m.dining_session_id ?? null }),
});

/** Meja aktif beserta id kunjungan aktifnya (meja tambahan ikut kunjungan meja utamanya) */
export const kueriMeja = (koneksi = db) =>
  koneksi('tables as t')
    .leftJoin('dining_sessions as k', function gabungKunjungan() {
      this.on('k.table_id', '=', koneksi.raw('coalesce(t.gabung_dengan, t.id)')).andOnVal('k.status', '=', 'aktif');
    })
    .where('t.aktif', true)
    .select('t.id', 't.nomor', 't.area', 't.kapasitas', 't.status', 't.gabung_dengan', 'k.id as dining_session_id');

/** GET /tables?area=&status= : semua meja aktif (tidak dibagi per halaman) + ringkasan seluruh meja */
export const daftarMeja = async ({ area, status } = {}) => {
  const semua = await kueriMeja().orderBy('t.nomor');
  const ringkasan = { total: semua.length, kosong: 0, terisi: 0, perlu_dibersihkan: 0 };
  for (const m of semua) ringkasan[m.status] += 1;

  const items = semua.filter((m) => (!area || m.area === area) && (!status || m.status === status));
  return { items: items.map(bentukMeja), ringkasan };
};

const ringkas = ({ id, nomor, kapasitas, area }) => ({ id, nomor, kapasitas, area });

/** Gabungan meja terbaik di satu area (atau null kalau tidak muat dengan maks 4 meja) */
const gabunganTerbaik = (mejaArea, jumlahOrang) => {
  const besarDulu = [...mejaArea].sort((a, b) => b.kapasitas - a.kapasitas || a.nomor.localeCompare(b.nomor));
  const pilih = [];
  let total = 0;
  for (const m of besarDulu) {
    if (pilih.length === MAKS_MEJA_GABUNG) break;
    pilih.push(m);
    total += m.kapasitas;
    if (total >= jumlahOrang) break;
  }
  if (total < jumlahOrang) return null;

  // Meja terakhir diganti meja terkecil yang masih cukup, supaya kursi kosong tidak terbuang
  const tanpaTerakhir = pilih.slice(0, -1);
  const kurang = jumlahOrang - tanpaTerakhir.reduce((s, m) => s + m.kapasitas, 0);
  const pengganti = besarDulu
    .filter((m) => !tanpaTerakhir.includes(m) && m.kapasitas >= kurang)
    .sort((a, b) => a.kapasitas - b.kapasitas || a.nomor.localeCompare(b.nomor))[0];
  const hasil = [...tanpaTerakhir, pengganti];
  return { meja: hasil, total: hasil.reduce((s, m) => s + m.kapasitas, 0) };
};

/** GET /tables/suggest?jumlah_orang=7&area= */
export const saranMeja = async ({ jumlah_orang: jumlahOrang, area }) => {
  const kosong = await db('tables')
    .where({ aktif: true, status: 'kosong' })
    .modify((q) => {
      if (area) q.where({ area });
    })
    .orderBy([{ column: 'kapasitas' }, { column: 'nomor' }])
    .select('id', 'nomor', 'area', 'kapasitas');

  const satu = kosong.find((m) => m.kapasitas >= jumlahOrang);
  if (satu) return { tipe: 'satu_meja', meja: [ringkas(satu)] };

  let terbaik = null;
  for (const namaArea of new Set(kosong.map((m) => m.area))) {
    const calon = gabunganTerbaik(
      kosong.filter((m) => m.area === namaArea),
      jumlahOrang,
    );
    if (
      calon &&
      (!terbaik ||
        calon.meja.length < terbaik.meja.length ||
        (calon.meja.length === terbaik.meja.length && calon.total < terbaik.total))
    ) {
      terbaik = calon;
    }
  }
  if (terbaik) return { tipe: 'gabung_meja', meja: terbaik.meja.map(ringkas), total_kursi: terbaik.total };

  return { tipe: 'waiting_list', meja: [], pesan: 'Tidak ada meja yang muat, daftarkan ke waiting list' };
};

/**
 * PATCH /tables/:id/status. Hanya perlu_dibersihkan -> kosong (meja sudah dibersihkan) dan
 * kosong -> perlu_dibersihkan. "terisi" hanya lewat POST /sessions (400); perubahan lain 409.
 */
const PERUBAHAN_BOLEH = { perlu_dibersihkan: 'kosong', kosong: 'perlu_dibersihkan' };

export const ubahStatusMeja = async (id, statusBaru) => {
  if (statusBaru === 'terisi') {
    throw HttpError.badRequest('Status terisi hanya bisa lewat mendudukkan tamu');
  }
  const meja = await db.transaction(async (trx) => {
    const m = await trx('tables').where({ id, aktif: true }).forUpdate().first();
    if (!m) throw HttpError.notFound('Meja tidak ditemukan');
    if (PERUBAHAN_BOLEH[m.status] !== statusBaru) {
      throw HttpError.conflict(`Meja ${m.nomor} sedang ${m.status.replace('_', ' ')}, tidak bisa diubah ke ${statusBaru.replace('_', ' ')}`);
    }
    await trx('tables').where({ id }).update({ status: statusBaru });
    return kueriMeja(trx).where('t.id', id).first();
  });

  emitTo([ROOM_STAF.penerima_tamu, ROOM_STAF.waiters], 'meja:berubah', bentukMeja(meja));
  return bentukMeja(meja);
};
