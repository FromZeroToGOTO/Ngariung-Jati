/**
 * Pre-order (kontrak API kelompok G): pelanggan yang masih antre memilih menu dari HP, lalu pesanan itu dikirim
 * ke dapur setelah mereka duduk, jadi makanan lebih cepat datang.
 *
 *   - Hanya selama antrean `menunggu` / `dipanggil`. Satu antrean satu pre-order; kirim lagi = isinya diganti
 *     (pesanan yang sama, tidak menumpuk pesanan batal). Unique index database menjaga satu pre-order aktif.
 *   - Menu diperiksa sama seperti pesanan biasa (semua harus bisa dipesan; nama dan harga disalin).
 *   - Belum tampil di dapur. Revisi tim 7 Des: keputusan di tangan TAMU. Setelah duduk dan scan meja + PIN, tamu
 *     melihat lagi pre-order-nya, boleh mengubah isinya, lalu mengirim sendiri (POST /public/sessions/:token/
 *     pre-order/send) atau membatalkannya. Staf tidak mengirim otomatis saat mendudukkan dan tidak bisa mengubah isi;
 *     staf hanya membantu atas permintaan tamu: lewat HP tamu (POST /orders/:id/request-approval, tamu menekan
 *     Setuju) atau, tanpa HP tamu, dengan menyatakan tamu sudah setuju (`tamu_setuju: true`). Setiap kirim / batal
 *     mencatat pelaku dan cara persetujuannya (migration 016). Pesanan yang dikirim ditempel ke kunjungan, jadi
 *     `diterima`, masuk dapur, dan dikabarkan seperti pesanan baru. Ketersediaan menu dicek ulang saat itu.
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
import { kabarkanStok, kunciUkuranMenu, kurangiStokPesanan } from './stok.service.js';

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

/** Isi permintaan waiters yang menunggu jawaban tamu (kolom migration 016) dikosongkan */
const TANPA_PERMINTAAN = { permintaan: null, permintaan_alasan: null, permintaan_oleh: null, permintaan_waktu: null };

/** Kunjungan aktif tamu pre-order ini (dibuat saat didudukkan), dikunci; belum duduk / sudah selesai -> 409 */
const kunciKunjunganTamu = async (trx, preOrder) => {
  const kunjungan = await trx('dining_sessions').where({ queue_entry_id: preOrder.queue_entry_id }).forUpdate().first();
  if (!kunjungan) throw HttpError.conflict('Pelanggan belum duduk');
  if (kunjungan.status !== 'aktif') throw HttpError.conflict('Kunjungan sudah selesai');
  return kunjungan;
};

/** Pre-order yang dikunci untuk dikirim / dibatalkan / diminta: harus pre-order yang masih menunggu */
const kunciPreOrderMenunggu = async (trx, id) => {
  const lama = await trx('orders').where({ id }).forUpdate().first();
  if (!lama) throw HttpError.notFound('Pesanan tidak ditemukan');
  if (lama.sumber !== 'pre_order') throw HttpError.conflict('Pesanan ini bukan pre-order');
  if (lama.status === 'dibatalkan') throw HttpError.conflict('Pre-order sudah dibatalkan');
  if (lama.status !== 'pre_order') throw HttpError.conflict('Pre-order sudah dikirim ke dapur');
  return lama;
};

/** Kabar ke penerima tamu/waiters dan HP tamu bahwa pre-order berubah (dikirim, batal, diminta, ditolak) */
const kabarkanPreOrder = (idKunjungan, isi) =>
  emitTo([ROOM_STAF.penerima_tamu, ...(idKunjungan ? [roomKunjungan(idKunjungan)] : [])], 'pre_order:berubah', isi);

/**
 * Kirim pre-order ke dapur setelah tamu duduk (revisi tim 7 Des: keputusan di tangan tamu).
 * `pelaku` = { id (akun staf, atau null untuk tamu), peran }; `persetujuan` = tamu_sendiri | hp_tamu | konfirmasi_staf.
 * `items` / `catatan` (opsional, hanya dari HP tamu) mengganti isi pre-order sebelum dikirim, jadi tamu bisa
 * menambah, mengurangi, atau menghapus menu setelah melihatnya lagi di meja.
 * Pesanan ditempel ke kunjungan, jadi `diterima`, masuk dapur (stok berkurang), dan dikabarkan seperti pesanan baru.
 * Bentuk jawaban sama dengan POST /orders: { id, meja, status, waktu_masuk_dapur, items, total }.
 */
export const kirimPreOrder = async ({ id, pelaku, persetujuan, items, catatan }) => {
  const { pesanan, isi, meja, kunjungan, tagihanDibukaUlang, stok } = await db.transaction(async (trx) => {
    const lama = await kunciPreOrderMenunggu(trx, id);
    const kunjunganTamu = await kunciKunjunganTamu(trx, lama);
    // Aturan sama dengan pesanan baru: tagihan terkunci -> 409, belum dibayar -> dibuka ulang
    const tagihanDibukaUlang = await bukaUlangTagihan(trx, kunjunganTamu.id);

    if (items) {
      // Tamu mengubah isi di meja: menu diperiksa seperti pesanan baru, nama dan harga disalin ulang
      await kunciUkuranMenu(
        trx,
        items.map((i) => i.menu_variant_id),
      );
      const perId = await periksaMenuPesanan(trx, items);
      await trx('order_items').where({ order_id: id }).del();
      await trx('order_items').insert(barisIsiPesanan(id, items, perId));
    }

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
      { id: pelaku.id ?? null, peran: pelaku.peran },
    );

    const [dikirim] = await trx('orders')
      .where({ id })
      .update({
        dining_session_id: kunjunganTamu.id,
        status: 'diterima',
        waktu_masuk_dapur: trx.fn.now(),
        ...(catatan !== undefined && { catatan: catatan || null }),
        dikirim_oleh: pelaku.id ?? null,
        dikirim_peran: pelaku.peran,
        persetujuan,
        ...TANPA_PERMINTAAN,
      })
      .returning('*');
    const mejaKunjungan = (await bacaMejaKunjungan([kunjunganTamu.table_id], trx)).get(kunjunganTamu.table_id) ?? [];
    return { pesanan: dikirim, isi: isiLama, meja: mejaKunjungan.map((m) => m.nomor), kunjungan: kunjunganTamu, tagihanDibukaUlang, stok };
  });
  await kabarkanStok(stok);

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
  kabarkanPreOrder(kunjungan.id, { id: pesanan.id, aksi: 'dikirim', persetujuan });

  const { items: isiBentuk, total } = bentukPreOrder(pesanan, isi);
  return {
    id: pesanan.id,
    meja: meja[0] ?? null,
    status: pesanan.status,
    waktu_masuk_dapur: pesanan.waktu_masuk_dapur,
    items: isiBentuk,
    total,
  };
};

/**
 * POST /orders/:id/confirm (penerima tamu, waiters, manager): staf mengirim pre-order atas permintaan tamu yang
 * tidak memakai HP. Route mewajibkan `tamu_setuju: true` (staf menyatakan tamu sudah melihat dan setuju).
 */
export const konfirmasiPreOrder = (id, user) =>
  kirimPreOrder({ id, pelaku: { id: user.id, peran: user.peran }, persetujuan: 'konfirmasi_staf' });

/**
 * Batalkan pre-order yang masih menunggu (tamu sendiri, atau staf atas persetujuan tamu). Pre-order belum
 * mengurangi stok, jadi tidak ada stok yang dikembalikan. Alasan wajib dari staf; dari tamu = "Dibatalkan tamu".
 */
export const batalkanPreOrder = async ({ id, pelaku, persetujuan, alasan }) => {
  const { pesanan, idKunjungan, antrean } = await db.transaction(async (trx) => {
    const lama = await kunciPreOrderMenunggu(trx, id);
    const kunjungan = await trx('dining_sessions').where({ queue_entry_id: lama.queue_entry_id, status: 'aktif' }).first('id');
    const [batal] = await trx('orders')
      .where({ id })
      .update({
        status: 'dibatalkan',
        waktu_batal: trx.fn.now(),
        alasan_batal: alasan,
        dibatalkan_oleh: pelaku.id ?? null,
        dibatalkan_peran: pelaku.peran,
        persetujuan,
        ...TANPA_PERMINTAAN,
      })
      .returning('*');
    const antreanTamu = await trx('queue_entries').where({ id: lama.queue_entry_id }).first();
    return { pesanan: batal, idKunjungan: kunjungan?.id ?? null, antrean: antreanTamu };
  });
  kabarkanPreOrder(idKunjungan, { id: pesanan.id, aksi: 'dibatalkan', persetujuan });
  // Tanda pre-order di daftar antrean penerima tamu ikut hilang
  if (antrean) void kabarkanPerubahanAntrean('pre_order_batal', antrean, { hanyaStaf: true });
  return { id: pesanan.id, status: pesanan.status, alasan_batal: pesanan.alasan_batal };
};

/**
 * POST /orders/:id/request-approval (penerima tamu, waiters, manager): minta tamu menyetujui pengiriman atau
 * pembatalan pre-order di HP-nya. HP tamu menampilkan pertanyaan (event pre_order:berubah aksi `diminta`); yang
 * benar-benar mengirim / membatalkan adalah jawaban Setuju dari tamu. Permintaan baru menggantikan yang lama.
 */
export const mintaPersetujuanPreOrder = async (id, { aksi, alasan }, user) => {
  const { idKunjungan, waktu } = await db.transaction(async (trx) => {
    const lama = await kunciPreOrderMenunggu(trx, id);
    const kunjungan = await kunciKunjunganTamu(trx, lama);
    const [baru] = await trx('orders')
      .where({ id })
      .update({
        permintaan: aksi,
        permintaan_alasan: aksi === 'batal' ? alasan : null,
        permintaan_oleh: user.id,
        permintaan_waktu: trx.fn.now(),
      })
      .returning('permintaan_waktu');
    return { idKunjungan: kunjungan.id, waktu: baru.permintaan_waktu };
  });
  const staf = await db('users').where({ id: user.id }).first('nama');
  const permintaan = { aksi, alasan: aksi === 'batal' ? alasan : null, nama_staf: staf?.nama ?? null, waktu };
  kabarkanPreOrder(idKunjungan, { id, aksi: 'diminta', permintaan });
  return { id, permintaan };
};

/** Pre-order yang menunggu milik kunjungan dari token (HP tamu yang sudah memasukkan PIN), atau 404 / 409 */
const preOrderDariToken = async (token) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');
  const kunjungan = await db('dining_sessions').where({ token }).first('id', 'status', 'queue_entry_id');
  if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');
  if (kunjungan.status !== 'aktif') throw HttpError.conflict('Kunjungan sudah selesai');
  const preOrder = kunjungan.queue_entry_id
    ? await db('orders').where({ queue_entry_id: kunjungan.queue_entry_id, sumber: 'pre_order', status: 'pre_order' }).first()
    : null;
  if (!preOrder) throw HttpError.notFound('Tidak ada pre-order yang menunggu dikirim');
  return { preOrder, idKunjungan: kunjungan.id };
};

const TAMU = { id: null, peran: 'pelanggan' };

/** POST /public/sessions/:token/pre-order/send: tamu mengirim pre-order-nya sendiri (boleh dengan isi yang diubah) */
export const kirimPreOrderTamu = async (token, { items, catatan } = {}) => {
  const { preOrder } = await preOrderDariToken(token);
  return kirimPreOrder({ id: preOrder.id, pelaku: TAMU, persetujuan: 'tamu_sendiri', items, catatan });
};

/** POST /public/sessions/:token/pre-order/cancel: tamu tidak jadi memakai pre-order-nya */
export const batalkanPreOrderTamu = async (token) => {
  const { preOrder } = await preOrderDariToken(token);
  return batalkanPreOrder({ id: preOrder.id, pelaku: TAMU, persetujuan: 'tamu_sendiri', alasan: 'Dibatalkan tamu dari meja' });
};

/**
 * POST /public/sessions/:token/pre-order/respond { setuju }: tamu menjawab permintaan waiters di HP-nya.
 * Setuju -> permintaan dijalankan atas nama waiters yang meminta (persetujuan `hp_tamu`); tidak -> permintaan
 * dihapus dan waiters dikabari (pre_order:berubah aksi `ditolak`).
 */
export const jawabPermintaanPreOrder = async (token, { setuju }) => {
  const { preOrder, idKunjungan } = await preOrderDariToken(token);
  if (!preOrder.permintaan) throw HttpError.conflict('Tidak ada permintaan dari pelayan');
  const staf = await db('users').where({ id: preOrder.permintaan_oleh }).first('id', 'peran');
  const pelaku = staf ? { id: staf.id, peran: staf.peran } : { id: null, peran: 'waiters' };

  if (!setuju) {
    const [baru] = await db('orders').where({ id: preOrder.id, status: 'pre_order' }).update(TANPA_PERMINTAAN).returning('id');
    if (!baru) throw HttpError.conflict('Pre-order sudah berubah, muat ulang halaman');
    kabarkanPreOrder(idKunjungan, { id: preOrder.id, aksi: 'ditolak', permintaan: preOrder.permintaan });
    return { id: preOrder.id, status: 'pre_order', disetujui: false };
  }
  if (preOrder.permintaan === 'kirim') {
    return { ...(await kirimPreOrder({ id: preOrder.id, pelaku, persetujuan: 'hp_tamu' })), disetujui: true };
  }
  return {
    ...(await batalkanPreOrder({ id: preOrder.id, pelaku, persetujuan: 'hp_tamu', alasan: preOrder.permintaan_alasan })),
    disetujui: true,
  };
};
