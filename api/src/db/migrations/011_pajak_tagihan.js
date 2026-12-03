/**
 * Migration 011: pajak tagihan (30 Nov 2026, keputusan PIC: pajak 10% ditambahkan di atas harga menu).
 * Acuan: docs/kontrak-api.md kelompok H dan docs/skema-database.md bagian `bills` dan `settings`.
 *
 * Tabel `bills`:
 *   - `pajak_persen`: tarif yang dipakai saat tagihan dihitung (dikunci di tagihan; mengubah pengaturan tidak
 *     mengubah tagihan yang sudah ada, kecuali tagihan yang belum dibayar lalu dihitung ulang).
 *   - `pajak`: rupiah pajak. `total` tetap = yang harus dibayar.
 *   - `subtotal`: kolom TERHITUNG (total - pajak), jadi total = subtotal + pajak selalu benar.
 *   Tagihan lama: pajak_persen 0, pajak 0, subtotal = total (memang dibuat tanpa pajak).
 *
 * Tabel `settings`: kunci baru `tagihan.pajak_persen` bernilai 10 (tidak menimpa bila sudah ada).
 */
const KUNCI = 'tagihan.pajak_persen';

export async function up(knex) {
  await knex.raw(`
    ALTER TABLE bills
      ADD COLUMN pajak_persen SMALLINT NOT NULL DEFAULT 0,
      ADD COLUMN pajak INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN subtotal INTEGER GENERATED ALWAYS AS (total - pajak) STORED,
      ADD CONSTRAINT bills_pajak_persen_check CHECK (pajak_persen BETWEEN 0 AND 100),
      ADD CONSTRAINT bills_pajak_check CHECK (pajak >= 0 AND pajak < total),
      ADD CONSTRAINT bills_pajak_tanpa_tarif_check CHECK (pajak_persen > 0 OR pajak = 0)
  `);
  await knex('settings')
    .insert({
      kunci: KUNCI,
      nilai: JSON.stringify(10),
      deskripsi: 'Pajak tagihan dalam persen, ditambahkan di atas harga menu. 0 = tanpa pajak',
    })
    .onConflict('kunci')
    .ignore();
}

export async function down(knex) {
  await knex('settings').where({ kunci: KUNCI }).del();
  await knex.raw(`
    ALTER TABLE bills
      DROP CONSTRAINT bills_pajak_tanpa_tarif_check,
      DROP CONSTRAINT bills_pajak_check,
      DROP CONSTRAINT bills_pajak_persen_check,
      DROP COLUMN subtotal,
      DROP COLUMN pajak,
      DROP COLUMN pajak_persen
  `);
}
