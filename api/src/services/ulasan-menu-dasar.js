/**
 * Pembaca ulasan menu (`menu_reviews`, migration 010) yang dipakai menu.service.js dan pesanan.service.js.
 * Dipisah dari ulasan-menu.service.js supaya tidak ada import yang saling melingkar.
 */
import { db } from '../db/knex.js';

/**
 * Menu yang dipesan kunjungan ini dan belum diulas: [{ menu_item_id, nama }], urut nama. Hanya pesanan yang sudah
 * masuk dapur (bukan pre-order yang belum dikirim) dan tidak dibatalkan, tanpa menu yang dibatalkan.
 */
export const bacaMenuBisaDiulas = async (idKunjungan, koneksi = db) =>
  koneksi('order_items as oi')
    .join('orders as o', 'o.id', 'oi.order_id')
    .join('menu_variants as v', 'v.id', 'oi.menu_variant_id')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .where('o.dining_session_id', idKunjungan)
    .whereNotIn('o.status', ['dibatalkan', 'pre_order'])
    .where('oi.dibatalkan', false)
    .whereNotExists(
      koneksi('menu_reviews as r').whereRaw('r.dining_session_id = o.dining_session_id').whereRaw('r.menu_item_id = m.id'),
    )
    .distinct('m.id as menu_item_id', 'm.nama')
    .orderBy('m.nama');

/**
 * Rata-rata bintang per menu dari ulasan yang tidak disembunyikan: Map menu_item_id -> { rata_rata, jumlah }.
 * rata_rata dibulatkan 1 angka di belakang koma.
 */
export const bacaRatingMenu = async (koneksi = db) => {
  const baris = await koneksi('menu_reviews')
    .where('disembunyikan', false)
    .groupBy('menu_item_id')
    .select('menu_item_id', koneksi.raw('round(avg(rating), 1)::float AS rata_rata'), koneksi.raw('count(*)::int AS jumlah'));
  return new Map(baris.map((b) => [b.menu_item_id, { rata_rata: b.rata_rata, jumlah: b.jumlah }]));
};
