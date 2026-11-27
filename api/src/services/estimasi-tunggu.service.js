/**
 * Estimasi waktu tunggu antrean (kontrak API "Kontrak layanan AI" no. 1: POST /ai/wait-time).
 *
 * - Model milik Rayhan dipanggil lewat layanan AI (batas waktu 3 detik).
 * - "Fitur AI tidak pernah membuat endpoint gagal": kalau layanan AI mati, lambat, atau jawabannya
 *   tidak sesuai kontrak, dipakai HITUNGAN CADANGAN di bawah.
 * - Data pribadi (nama, nomor HP) tidak pernah dikirim ke layanan AI.
 * - Cache singkat: halaman status 150 pelanggan yang diperbarui bersamaan tidak memanggil AI
 *   berkali-kali untuk masukan yang sama.
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';

const BATAS_WAKTU_AI_MS = 3000;
const UMUR_CACHE_MS = 30_000;
const MAKS_ISI_CACHE = 500;
/** Setelah AI gagal, langsung pakai cadangan selama jeda ini (tidak menunggu 3 detik berulang-ulang) */
const JEDA_SETELAH_GAGAL_MS = 30_000;
const LAMA_DUDUK_BAWAAN_MENIT = 60;
/** Cabang 2: 120 kursi. Dipakai kalau tabel meja masih kosong (misalnya database tes tanpa seed) */
const KURSI_BAWAAN = 120;
const MAKS_MENIT = 24 * 60;

const cache = new Map();
let waktuGagalTerakhir = 0;

/**
 * Keadaan restoran yang sama untuk semua antrean dalam satu perhitungan:
 * meja aktif, meja kosong per kapasitas, total kursi, dan rata-rata lama duduk 4 minggu terakhir.
 */
export const bacaKeadaanRestoran = async (koneksi = db) => {
  const meja = await koneksi('tables').where({ aktif: true }).select('kapasitas', 'status');

  const kosongPerKapasitas = {};
  let totalKursi = 0;
  for (const { kapasitas, status } of meja) {
    totalKursi += kapasitas;
    kosongPerKapasitas[kapasitas] ??= 0;
    if (status === 'kosong') kosongPerKapasitas[kapasitas] += 1;
  }

  const { rata } = await koneksi('dining_sessions')
    .whereNotNull('waktu_selesai')
    .where('waktu_selesai', '>=', koneksi.raw("now() - interval '28 days'"))
    .first(koneksi.raw('avg(extract(epoch from (waktu_selesai - waktu_duduk)) / 60) as rata'));
  const rataMenit = Number(rata);

  return {
    meja: {
      total: meja.length,
      kosong: meja.filter((m) => m.status === 'kosong').length,
      kosong_per_kapasitas: Object.fromEntries(
        Object.entries(kosongPerKapasitas).map(([kapasitas, jumlah]) => [String(kapasitas), jumlah]),
      ),
    },
    totalKursi: totalKursi || KURSI_BAWAAN,
    rataLamaDudukMenit:
      Number.isFinite(rataMenit) && rataMenit > 0 ? Math.min(Math.round(rataMenit), 300) : LAMA_DUDUK_BAWAAN_MENIT,
  };
};

/** Ada satu meja kosong yang muat untuk grup ini? */
const adaMejaMuat = (keadaan, jumlahOrang) =>
  Object.entries(keadaan.meja.kosong_per_kapasitas).some(
    ([kapasitas, jumlah]) => jumlah > 0 && Number(kapasitas) >= jumlahOrang,
  );

/**
 * Hitungan cadangan: kursi yang kosong lagi per menit = total kursi / rata-rata lama duduk.
 * Contoh 120 kursi, duduk 60 menit -> 2 kursi per menit. Grup harus menunggu sampai kursi untuk
 * orang di depannya DAN untuk grupnya sendiri kosong.
 */
export const hitungCadangan = ({ keadaan, grupDiDepan, orangDiDepan, jumlahOrang }) => {
  if (grupDiDepan === 0 && adaMejaMuat(keadaan, jumlahOrang)) {
    return { estimasi_menit: 0, estimasi_min: 0, estimasi_max: 5 };
  }
  const kursiPerMenit = keadaan.totalKursi / keadaan.rataLamaDudukMenit;
  const menit = Math.min(Math.max(5, Math.ceil((orangDiDepan + jumlahOrang) / kursiPerMenit)), MAKS_MENIT);
  return {
    estimasi_menit: menit,
    estimasi_min: Math.round(menit * 0.8),
    estimasi_max: Math.round(menit * 1.3) + 5,
  };
};

/** Backend memeriksa ulang setiap jawaban AI sebelum dipakai (kontrak) */
const jawabanAiSah = (jawaban) => {
  const { estimasi_menit: menit, estimasi_min: min, estimasi_max: max } = jawaban ?? {};
  return (
    [menit, min, max].every(Number.isInteger) && min >= 0 && min <= menit && menit <= max && max <= MAKS_MENIT
  );
};

const tanyaAi = async (masukan) => {
  const res = await fetch(`${env.aiServiceUrl}/ai/wait-time`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': env.aiServiceApiKey },
    body: JSON.stringify(masukan),
    signal: AbortSignal.timeout(BATAS_WAKTU_AI_MS),
  });
  if (!res.ok) throw new Error(`layanan AI menjawab ${res.status}`);
  const jawaban = await res.json();
  if (!jawabanAiSah(jawaban)) throw new Error('jawaban layanan AI tidak sesuai kontrak');
  const { estimasi_menit, estimasi_min, estimasi_max } = jawaban;
  return { estimasi_menit, estimasi_min, estimasi_max };
};

/**
 * Estimasi untuk satu grup. Tidak pernah melempar error.
 * Mengembalikan { estimasi_menit, estimasi_min, estimasi_max, sumber: 'ai' | 'cadangan' }
 */
export const hitungEstimasi = async ({ keadaan, grupDiDepan, orangDiDepan, jumlahOrang }) => {
  const kunci = JSON.stringify([grupDiDepan, orangDiDepan, jumlahOrang, keadaan.meja, keadaan.rataLamaDudukMenit]);
  const tersimpan = cache.get(kunci);
  if (tersimpan && Date.now() - tersimpan.waktu < UMUR_CACHE_MS) return tersimpan.hasil;

  let hasil;
  if (Date.now() - waktuGagalTerakhir >= JEDA_SETELAH_GAGAL_MS) {
    try {
      const estimasi = await tanyaAi({
        waktu: new Date().toISOString(),
        jumlah_orang: jumlahOrang,
        grup_di_depan: grupDiDepan,
        orang_di_depan: orangDiDepan,
        meja: keadaan.meja,
        rata_rata_lama_duduk_menit: keadaan.rataLamaDudukMenit,
      });
      hasil = { ...estimasi, sumber: 'ai' };
    } catch (err) {
      waktuGagalTerakhir = Date.now();
      if (!env.isTest) console.warn(`[estimasi antrean] pakai hitungan cadangan: ${err.message}`);
    }
  }
  hasil ??= { ...hitungCadangan({ keadaan, grupDiDepan, orangDiDepan, jumlahOrang }), sumber: 'cadangan' };

  if (cache.size >= MAKS_ISI_CACHE) cache.clear();
  cache.set(kunci, { waktu: Date.now(), hasil });
  return hasil;
};

/** Khusus tes: kosongkan cache dan catatan gagal */
export const resetEstimasi = () => {
  cache.clear();
  waktuGagalTerakhir = 0;
};
