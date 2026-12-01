/**
 * Pre-order (kontrak API kelompok G): pelanggan yang masih antre memilih menu dari HP, lalu pesanan itu dikirim
 * ke dapur setelah mereka duduk, jadi makanan lebih cepat datang.
 *
 *   - Hanya selama antrean `menunggu` / `dipanggil`. Satu antrean satu pre-order; kirim lagi = isinya diganti
 *     (pesanan yang sama, tidak menumpuk pesanan batal). Unique index database menjaga satu pre-order aktif.
 *   - Menu diperiksa sama seperti pesanan biasa (semua harus bisa dipesan; nama dan harga disalin).
 *   - Belum tampil di dapur. Setelah tamu duduk, penerima tamu (saat mendudukkan) atau waiters mengirimnya
 *     (POST /orders/:id/confirm): pesanan ditempel ke kunjungan, jadi `diterima`, masuk dapur, dan dikabarkan
 *     seperti pesanan baru. Ketersediaan menu dicek ulang saat itu.
 *   - Antrean dilewati/dibatalkan, atau kunjungan selesai sebelum dikirim -> pre-order ikut batal
 *     (antrean.service.js, kunjungan.service.js).
 *   - Simpan/ganti/batal oleh pelanggan dikabarkan ke penerima tamu (antrean:berubah aksi pre_order /
 *     pre_order_batal), supaya tanda pre-order di daftar antrean langsung muncul tanpa menunggu muat ulang berkala.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, roomKunjungan, ROOM_STAF } from '../realtime/socket.js';
import { kabarkanPerubahanAntrean, STATUS_BISA_PRE_ORDER } from './antrean.service.js';
import { bukaUlangTagihan, kabarkanTagihanDibukaUlang } from './aturan-tagihan.js';
import { bacaMejaKunjungan } from './kunjungan.service.js';
import {
  barisIsiPesanan,
  bentukKartuDapur,
  menuPesananYangHabis,
  periksaMenuPesanan,
  tokenSah,
} from './pesanan.service.js';
import { bentukPreOrder } from './pre-order-antrean.js';
import { kabarkanMenuStok, kunciUkuranMenu, kurangiStokPesanan } from './stok.service.js';

const PESAN_TIDAK_ANTRE = 'Pre-order hanya bisa selama masih menunggu giliran';

/** Antrean dari token, dikunci untuk transaksi ini */
const kunciAntrean = async (trx, token) => {
  if (!tokenSah(token)) throw HttpError.notFound('Antrean tidak ditemukan');
  const antrean = await trx('queue_entries').where({ token }).forUpdate().first();
  if (!antrean) throw HttpError.notFound('Antrean tidak ditemukan');
  return antrean;
};

/** Pre-order antrean ini yang belum dibatalkan, dikunci */
const kunciPreOrder = (trx, idAntrean) =>
  trx('orders').where({ queue_entry_id: idAntrean, sumber: 'pre_order' }).whereNot('status', 'dibatalkan').forUpdate().first();

/**
 * POST /public/queue/:token/pre-order: simpan pre-order, atau ganti isinya kalau sudah ada.
 * data = { items, catatan? } (sudah divalidasi route, sama dengan pesanan QR).
 * Mengembalikan { preOrder, baru, kabar } — kabar = Promise pengiriman real-time.
 */
export const simpanPreOrder = async (token, { items, catatan }) => {
  const { antrean, pesanan, isi, baru } = await db.transaction(async (trx) => {
    const antrean = await kunciAntrean(trx, token);
    if (!STATUS_BISA_PRE_ORDER.includes(antrean.status)) throw HttpError.conflict(PESAN_TIDAK_ANTRE);

    const perId = await periksaMenuPesanan(trx, items);
    const lama = await kunciPreOrder(trx, antrean.id);
    // Selama masih antre, pre-order belum mungkin dikirim ke dapur; pengaman kalau keadaan tidak wajar
    if (lama && lama.status !== 'pre_order') throw HttpError.conflict('Pre-order sudah dikirim ke dapur');

    let simpan;
    if (lama) {
      await trx('order_items').where({ order_id: lama.id }).del();
      [simpan] = await trx('orders')
        .where({ id: lama.id })
        .update({ catatan: catatan || null })
        .returning('*');
    } else {
      [simpan] = await trx('orders')
        .insert({ queue_entry_id: antrean.id, sumber: 'pre_order', status: 'pre_order', catatan: catatan || null })
        .returning('*');
    }
    const isiBaru = await trx('order_items').insert(barisIsiPesanan(simpan.id, items, perId)).returning('*');
    return { antrean, pesanan: simpan, isi: isiBaru.sort((a, b) => a.id - b.id), baru: !lama };
  });
  // Posisi siapa pun tidak berubah: cukup penerima tamu yang dikabari (setelah transaksi selesai)
  const kabar = kabarkanPerubahanAntrean('pre_order', antrean, { hanyaStaf: true });
  return { preOrder: bentukPreOrder(pesanan, isi), baru, kabar };
};

/**
 * DELETE /public/queue/:token/pre-order: pelanggan tidak jadi pre-order (selama belum dikirim ke dapur).
 * Mengembalikan { hasil, kabar }.
 */
export const hapusPreOrder = async (token) => {
  const { antrean, pesanan } = await db.transaction(async (trx) => {
    const antrean = await kunciAntrean(trx, token);
    const lama = await kunciPreOrder(trx, antrean.id);
    if (!lama) throw HttpError.notFound('Belum ada pre-order');
    if (lama.status !== 'pre_order') throw HttpError.conflict('Pre-order sudah dikirim ke dapur, minta pelayan untuk membatalkan');
    const [batal] = await trx('orders')
      .where({ id: lama.id })
      .update({ status: 'dibatalkan', waktu_batal: trx.fn.now(), alasan_batal: 'Dibatalkan pelanggan', dibatalkan_peran: 'pelanggan' })
      .returning('*');
    return { antrean, pesanan: batal };
  });
  const kabar = kabarkanPerubahanAntrean('pre_order_batal', antrean, { hanyaStaf: true });
  return { hasil: { id: pesanan.id, status: pesanan.status }, kabar };
};

/**
 * POST /orders/:id/confirm (penerima tamu, waiters, manager): kirim pre-order ke dapur setelah tamunya duduk.
 * Bentuk jawaban sama dengan POST /orders: { id, meja, status, waktu_masuk_dapur, items, total }.
 */
export const konfirmasiPreOrder = async (id, user) => {
  const { pesanan, isi, meja, kunjungan, tagihanDibukaUlang, stok } = await db.transaction(async (trx) => {
    const lama = await trx('orders').where({ id }).forUpdate().first();
    if (!lama) throw HttpError.notFound('Pesanan tidak ditemukan');
    if (lama.sumber !== 'pre_order') throw HttpError.conflict('Pesanan ini bukan pre-order');
    if (lama.status === 'dibatalkan') throw HttpError.conflict('Pre-order sudah dibatalkan');
    if (lama.status !== 'pre_order') throw HttpError.conflict('Pre-order sudah dikirim ke dapur');

    // Kunjungan dari antrean pre-order ini (dibuat saat tamu didudukkan)
    const kunjunganTamu = await trx('dining_sessions').where({ queue_entry_id: lama.queue_entry_id }).forUpdate().first();
    if (!kunjunganTamu) throw HttpError.conflict('Pelanggan belum duduk');
    if (kunjunganTamu.status !== 'aktif') throw HttpError.conflict('Kunjungan sudah selesai');
    // Aturan sama dengan pesanan baru: tagihan terkunci -> 409, belum dibayar -> dibuka ulang
    const tagihanDibukaUlang = await bukaUlangTagihan(trx, kunjunganTamu.id);

    const isiLama = await trx('order_items').where({ order_id: id }).orderBy('id');
    await kunciUkuranMenu(
      trx,
      isiLama.map((i) => i.menu_variant_id),
    );
    const habis = await menuPesananYangHabis(trx, isiLama);
    if (habis.length > 0) throw HttpError.conflict('Beberapa menu sedang habis', habis);
    // Stok baru berkurang saat pre-order masuk dapur (menu yang sudah dibatalkan dilewati, jumlahnya dihitung 0)
    const stok = await kurangiStokPesanan(
      trx,
      id,
      isiLama.map((i) => (i.dibatalkan ? { ...i, jumlah: 0 } : i)),
      { id: user?.id ?? null, peran: user?.peran ?? 'sistem' },
    );

    const [dikirim] = await trx('orders')
      .where({ id })
      .update({ dining_session_id: kunjunganTamu.id, status: 'diterima', waktu_masuk_dapur: trx.fn.now() })
      .returning('*');
    const mejaKunjungan = (await bacaMejaKunjungan([kunjunganTamu.table_id], trx)).get(kunjunganTamu.table_id) ?? [];
    return { pesanan: dikirim, isi: isiLama, meja: mejaKunjungan.map((m) => m.nomor), kunjungan: kunjunganTamu, tagihanDibukaUlang, stok };
  });
  await kabarkanMenuStok(stok.menuBerubah);

  if (tagihanDibukaUlang) kabarkanTagihanDibukaUlang(tagihanDibukaUlang, kunjungan.id, meja);

  // Masuk dapur seperti pesanan baru; HP tamu (room kunjungan) mengambil ulang daftar pesanannya
  emitTo([ROOM_STAF.dapur, ROOM_STAF.waiters], 'pesanan:baru', bentukKartuDapur(pesanan, meja, isi));
  emitTo(roomKunjungan(kunjungan.id), 'pesanan:status', {
    id: pesanan.id,
    meja,
    status: pesanan.status,
    waktu_dimasak: pesanan.waktu_dimasak,
    waktu_siap: pesanan.waktu_siap,
    waktu_disajikan: pesanan.waktu_disajikan,
  });

  const { items, total } = bentukPreOrder(pesanan, isi);
  return {
    id: pesanan.id,
    meja: meja[0] ?? null,
    status: pesanan.status,
    waktu_masuk_dapur: pesanan.waktu_masuk_dapur,
    items,
    total,
  };
};
