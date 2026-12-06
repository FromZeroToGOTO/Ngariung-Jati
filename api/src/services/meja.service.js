/**
 * Meja (tabel `tables`, kontrak API kelompok B): daftar meja dan saran meja.
 *
 * Saran meja (docs/skema-database.md bagian 2), hanya meja `aktif` dan `kosong`:
 *   1. satu meja TERKECIL yang muat (kapasitas >= jumlah orang)
 *   2. tidak ada -> gabung meja di AREA YANG SAMA dengan jumlah meja PALING SEDIKIT (maks MAKS_MEJA_GABUNG, sama
 *      dengan POST /sessions), kalau sama banyak pilih yang sisa kursinya paling sedikit
 *   3. tetap tidak muat -> waiting list
 * Ini HANYA saran; penerima tamu boleh memilih meja lain.
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_STAF } from '../realtime/socket.js';

/**
 * Batas meja dalam satu kunjungan (gabung meja). Revisi tim 7 Des: dinaikkan dari 4 ke 10, supaya rombongan besar
 * di indoor (meja 4 kursi) tetap muat: 30 orang = 8 meja. Saran tetap memilih meja PALING SEDIKIT, jadi rombongan
 * kecil tidak terpengaruh; penerima tamu / waiters boleh memilih sendiri sampai batas ini.
 */
export const MAKS_MEJA_GABUNG = 10;

/** Penerima event meja:berubah (kontrak "Daftar event") */
export const ROOM_MEJA = [ROOM_STAF.penerima_tamu, ROOM_STAF.waiters];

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

/** Gabungan meja terbaik di satu area (atau null kalau tidak muat dengan maks MAKS_MEJA_GABUNG meja) */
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
 * Kirim meja:berubah untuk meja-meja ini (dibaca ulang supaya bentuknya sama dengan GET /tables).
 * Dipanggil SETELAH transaksi selesai, jadi tidak pernah melempar error: database yang tersendat sesaat
 * tidak boleh membuat staf melihat "gagal" padahal perubahannya sudah tersimpan.
 */
export const kabarkanMeja = async (idMeja) => {
  if (idMeja.length === 0) return;
  try {
    const baris = await kueriMeja().whereIn('t.id', idMeja);
    for (const m of baris) emitTo(ROOM_MEJA, 'meja:berubah', bentukMeja(m));
  } catch (err) {
    if (!env.isTest) console.warn(`[meja] kabar meja:berubah gagal: ${err.message}`);
  }
};

/**
 * PATCH /tables/:id/status: hanya perlu_dibersihkan -> kosong (sudah dibersihkan) dan
 * kosong -> perlu_dibersihkan (ditandai kotor lagi). Meja `terisi` hanya berubah lewat kunjungan.
 * Update bersyarat (WHERE status = status lama), jadi dua staf yang menekan bersamaan tidak saling menimpa.
 */
export const ubahStatusMeja = async (id, statusBaru) => {
  const meja = await db('tables').where({ id, aktif: true }).first('id', 'nomor', 'status');
  if (!meja) throw HttpError.notFound('Meja tidak ditemukan');
  if (meja.status === 'terisi') throw HttpError.conflict(`Meja ${meja.nomor} sedang dipakai`);
  if (meja.status === statusBaru) {
    throw HttpError.conflict(
      statusBaru === 'kosong' ? `Meja ${meja.nomor} sudah kosong` : `Meja ${meja.nomor} sudah ditandai perlu dibersihkan`,
    );
  }

  const jumlah = await db('tables').where({ id, status: meja.status }).update({ status: statusBaru });
  if (jumlah === 0) throw HttpError.conflict(`Status meja ${meja.nomor} baru saja berubah, muat ulang halaman`);

  const [baru] = await kueriMeja().where('t.id', id);
  // Meja dinonaktifkan tepat di antara update dan baca ulang (sangat jarang): jawab 404, bukan 500
  if (!baru) throw HttpError.notFound('Meja tidak ditemukan');
  emitTo(ROOM_MEJA, 'meja:berubah', bentukMeja(baru));
  return bentukMeja(baru);
};

/** GET /tables/qr: link QR setiap meja aktif untuk dicetak (manager) */
export const daftarQrMeja = async () => {
  const meja = await db('tables').where({ aktif: true }).orderBy('nomor').select('nomor', 'area', 'kapasitas', 'qr_token');
  return {
    items: meja.map(({ nomor, area, kapasitas, qr_token: qrToken }) => ({
      nomor,
      area,
      kapasitas,
      url: `${env.webPublicUrl}/m/${qrToken}`,
    })),
  };
};
