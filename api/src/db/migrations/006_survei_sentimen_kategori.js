/**
 * Migration 006: daftar sentimen dan kategori survei disesuaikan dengan model analisis survei (25 Nov 2026).
 * Acuan: docs/kontrak-api.md kelompok I dan bagian AI `POST /ai/survey/analyze`,
 * ml/service/docs/rancangan_analisis_survei.md.
 *
 * Perubahan:
 *   - Sentimen ditentukan dari TEKS komentar (bukan bintang): `positif` / `negatif` / `campuran`.
 *     `campuran` = pujian dan keluhan dalam satu komentar (menggantikan `netral`).
 *   - Kategori = topik yang dibahas komentar, 8 pilihan (menggantikan 5 kategori lama).
 *   - Survei TANPA komentar tidak dianalisis: `status_analisis = 'tanpa_komentar'`, sentimen dan kategori kosong.
 *
 * Data lama yang tidak sesuai aturan baru dikosongkan lalu dianalisis ulang oleh pengecek berkala
 * (status `menunggu`), atau ditandai `tanpa_komentar` bila komentarnya kosong.
 */
import { daftarPilihan } from '../migration-helpers.js';

const SENTIMEN_BARU = ['positif', 'negatif', 'campuran'];
const KATEGORI_BARU = [
  'rasa_makanan', 'waktu_tunggu', 'pelayanan', 'harga', 'suasana_tempat', 'fasilitas_kebersihan', 'lokasi_akses',
  'lainnya',
];
const STATUS_BARU = ['menunggu', 'selesai', 'gagal', 'tanpa_komentar'];

const SENTIMEN_LAMA = ['positif', 'netral', 'negatif'];
const KATEGORI_LAMA = ['rasa', 'waktu_tunggu', 'pelayanan', 'kebersihan', 'lainnya'];
const STATUS_LAMA = ['menunggu', 'selesai', 'gagal'];

const TANPA_KOMENTAR = "(komentar IS NULL OR btrim(komentar) = '')";

const gantiCek = async (knex, sentimen, kategori, status) => {
  await knex.raw('ALTER TABLE surveys DROP CONSTRAINT surveys_sentimen_check');
  await knex.raw('ALTER TABLE surveys DROP CONSTRAINT surveys_kategori_check');
  await knex.raw('ALTER TABLE surveys DROP CONSTRAINT surveys_status_analisis_check');
  await knex.raw(`ALTER TABLE surveys ADD CONSTRAINT surveys_sentimen_check
    CHECK (sentimen IS NULL OR sentimen IN (${daftarPilihan(sentimen)}))`);
  await knex.raw(`ALTER TABLE surveys ADD CONSTRAINT surveys_kategori_check
    CHECK (kategori IS NULL OR kategori <@ ARRAY[${daftarPilihan(kategori)}]::text[])`);
  await knex.raw(`ALTER TABLE surveys ADD CONSTRAINT surveys_status_analisis_check
    CHECK (status_analisis IN (${daftarPilihan(status)}))`);
};

const kosongkanAnalisis = (statusBaru) => `
  sentimen = NULL, kategori = NULL, model_analisis = NULL, waktu_dianalisis = NULL, percobaan_analisis = 0,
  status_analisis = ${statusBaru}`;

export async function up(knex) {
  // 1. Survei tanpa komentar: tidak dianalisis (dulu sentimennya diambil dari bintang)
  await knex.raw(`UPDATE surveys SET ${kosongkanAnalisis("'menunggu'")} WHERE ${TANPA_KOMENTAR}`);
  // 2. Hasil analisis lama yang tidak sesuai daftar baru: dianalisis ulang
  await knex.raw(`
    UPDATE surveys SET ${kosongkanAnalisis("'menunggu'")}
    WHERE sentimen = 'netral'
       OR NOT (kategori <@ ARRAY[${daftarPilihan(KATEGORI_BARU)}]::text[])`);
  await gantiCek(knex, SENTIMEN_BARU, KATEGORI_BARU, STATUS_BARU);
  await knex.raw(`UPDATE surveys SET status_analisis = 'tanpa_komentar' WHERE ${TANPA_KOMENTAR}`);
}

export async function down(knex) {
  // Kebalikan: hasil yang tidak muat di daftar lama dianalisis ulang, survei tanpa komentar kembali `menunggu`
  await knex.raw(`
    UPDATE surveys SET ${kosongkanAnalisis("'menunggu'")}
    WHERE status_analisis = 'tanpa_komentar'
       OR sentimen = 'campuran'
       OR NOT (kategori <@ ARRAY[${daftarPilihan(KATEGORI_LAMA)}]::text[])`);
  await gantiCek(knex, SENTIMEN_LAMA, KATEGORI_LAMA, STATUS_LAMA);
}
