/**
 * Data pre-order per antrean (kontrak API kelompok G). Pre-order = baris `orders` dengan sumber dan status
 * `pre_order` yang menempel ke antrean (queue_entry_id), belum punya kunjungan dan belum tampil di dapur.
 *
 * Modul daun: hanya memakai database, tanpa import service lain, karena dipakai service antrean, kunjungan,
 * pesanan, tagihan, dan pre-order (mencegah import melingkar).
 */
import { db } from '../db/knex.js';

/** Pre-order yang belum dikirim ke dapur */
const MENUNGGU = { sumber: 'pre_order', status: 'pre_order' };

const bentukItem = (i) => ({
  id: i.id,
  menu_variant_id: i.menu_variant_id,
  nama_menu: i.nama_menu,
  nama_varian: i.nama_varian,
  harga_satuan: i.harga_satuan,
  jumlah: i.jumlah,
  subtotal: i.harga_satuan * i.jumlah,
  catatan: i.catatan,
  dibatalkan: i.dibatalkan,
  ...(i.dibatalkan && { alasan_batal: i.alasan_batal }),
});

/** Bentuk pre-order untuk pelanggan dan staf. Menu yang dibatalkan tetap tampil, tidak dihitung */
export const bentukPreOrder = (pesanan, isi) => {
  const items = isi.map(bentukItem);
  return {
    id: pesanan.id,
    status: pesanan.status,
    catatan: pesanan.catatan,
    waktu_masuk_dapur: pesanan.waktu_masuk_dapur,
    items,
    total: pesanan.status === 'dibatalkan' ? 0 : items.filter((i) => !i.dibatalkan).reduce((s, i) => s + i.subtotal, 0),
  };
};

/** Pre-order antrean ini yang belum dibatalkan (masih menunggu atau sudah dikirim ke dapur), atau null */
export const bacaPreOrder = async (idAntrean, koneksi = db) => {
  const pesanan = await koneksi('orders')
    .where({ queue_entry_id: idAntrean, sumber: 'pre_order' })
    .whereNot('status', 'dibatalkan')
    .first();
  if (!pesanan) return null;
  const isi = await koneksi('order_items').where({ order_id: pesanan.id }).orderBy('id');
  return bentukPreOrder(pesanan, isi);
};

/** Ringkasan pre-order yang belum dikirim ke dapur: Map id antrean -> { id, jumlah_item, total } */
export const ringkasPreOrderMenunggu = async (idAntrean, koneksi = db) => {
  const peta = new Map();
  if (idAntrean.length === 0) return peta;
  const baris = await koneksi('orders as o')
    .join('order_items as i', 'i.order_id', 'o.id')
    .whereIn('o.queue_entry_id', idAntrean)
    .where({ 'o.sumber': 'pre_order', 'o.status': 'pre_order', 'i.dibatalkan': false })
    .groupBy('o.id', 'o.queue_entry_id')
    .select(
      'o.id',
      'o.queue_entry_id',
      koneksi.raw('sum(i.jumlah)::int AS jumlah_item'),
      koneksi.raw('sum(i.jumlah * i.harga_satuan)::int AS total'),
    );
  for (const b of baris) peta.set(b.queue_entry_id, { id: b.id, jumlah_item: b.jumlah_item, total: b.total });
  return peta;
};

/**
 * Pre-order antrean ini yang BELUM dikirim ke dapur, lengkap dengan isinya dan permintaan waiters yang menunggu
 * jawaban tamu (revisi 7 Des, migration 016), atau null. Untuk halaman meja tamu (GET /public/sessions/:token):
 * tamu melihat lagi pre-order-nya lalu mengirim, mengubah, atau membatalkan sendiri.
 */
export const bacaPreOrderMenunggu = async (idAntrean, koneksi = db) => {
  if (!idAntrean) return null;
  const pesanan = await koneksi('orders as o')
    .leftJoin('users as u', 'u.id', 'o.permintaan_oleh')
    .where({ 'o.queue_entry_id': idAntrean, 'o.sumber': 'pre_order', 'o.status': 'pre_order' })
    .first('o.*', 'u.nama as nama_peminta');
  if (!pesanan) return null;
  const isi = await koneksi('order_items').where({ order_id: pesanan.id }).orderBy('id');
  return {
    ...bentukPreOrder(pesanan, isi),
    permintaan: pesanan.permintaan
      ? {
          aksi: pesanan.permintaan,
          alasan: pesanan.permintaan_alasan,
          nama_staf: pesanan.nama_peminta ?? null,
          waktu: pesanan.permintaan_waktu,
        }
      : null,
  };
};

/** Antrean ini masih punya pre-order yang belum dikirim ke dapur? */
export const adaPreOrderMenunggu = async (idAntrean, koneksi = db) => {
  if (!idAntrean) return false;
  return Boolean(await koneksi('orders').where({ queue_entry_id: idAntrean, ...MENUNGGU }).first('id'));
};

/**
 * Pre-order yang belum dikirim ke dapur ikut dibatalkan: antrean dilewati/dibatalkan, atau kunjungan selesai
 * sebelum pre-order dikonfirmasi. Dipanggil di dalam transaksi perubahan itu. Mengembalikan yang dibatalkan.
 */
export const batalkanPreOrderMenunggu = async (koneksi, idAntrean, alasan) => {
  if (idAntrean.length === 0) return [];
  return koneksi('orders')
    .whereIn('queue_entry_id', idAntrean)
    .where(MENUNGGU)
    .update({ status: 'dibatalkan', waktu_batal: koneksi.fn.now(), alasan_batal: alasan, dibatalkan_peran: 'sistem' })
    .returning(['id', 'queue_entry_id']);
};
