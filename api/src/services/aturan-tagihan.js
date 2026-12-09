/**
 * Aturan tagihan yang dipakai bersama pesanan, pre-order, kunjungan, dan tagihan (kontrak API kelompok H).
 * Modul terpisah supaya pesanan.service.js tidak perlu meng-import tagihan.service.js (yang meng-import pesanan).
 *
 * Pesanan tambahan setelah tagihan dibuat (diputuskan 29 Nov):
 *   - Tagihan BERLAKU = lunas, atau punya bagian `menunggu`/`berhasil`.
 *   - Tagihan TERKUNCI = lunas, atau sudah ada bagian `berhasil`: pesanan baru ditolak (409).
 *   - Selama belum terkunci, pesanan baru tetap masuk dan bagian yang masih `menunggu` dibatalkan: tagihan DIBUKA
 *     ULANG (`belum_lunas` tanpa bagian aktif). Bagi kunjungan statusnya sama dengan belum ada tagihan; tamu meminta
 *     tagihan lagi setelah semua pesanan disajikan (nomornya tetap, total dihitung ulang).
 *   - Keadaan ini dihitung dari `payments`, tanpa kolom baru.
 */
import { HttpError } from '../utils/http-error.js';
import { emitTo, roomKunjungan, ROOM_STAF } from '../realtime/socket.js';

export const PESAN_TAGIHAN_LUNAS = 'Tagihan sudah lunas, pesanan baru tidak bisa ditambahkan';
export const PESAN_SEBAGIAN_DIBAYAR = 'Sebagian tagihan sudah dibayar, pesanan baru tidak bisa ditambahkan. Silakan hubungi kasir';

/**
 * Tagihan satu kunjungan beserta keadaannya, atau null kalau belum pernah dibuat:
 *   { id, nomor, total, status, waktu_lunas, berlaku, terkunci }
 * `kunci`: tagihan dikunci FOR UPDATE (di dalam transaksi). Pembayaran juga mengunci tagihan lebih dulu, jadi tidak
 * ada bagian yang bisa dibayar di antara pemeriksaan ini dan pembatalan bagiannya.
 */
export const bacaTagihanKunjungan = async (koneksi, idKunjungan, { kunci = false } = {}) => {
  const tagihan = await koneksi('bills')
    .where({ dining_session_id: idKunjungan })
    .modify((q) => {
      if (kunci) q.forUpdate();
    })
    .first('id', 'nomor', 'total', 'status', 'waktu_lunas');
  if (!tagihan) return null;

  const bagian = await koneksi('payments')
    .where({ bill_id: tagihan.id })
    .first(
      koneksi.raw("count(*) FILTER (WHERE status <> 'dibatalkan') > 0 AS ada_aktif"),
      // Menunggu konfirmasi QRIS juga mengunci: tamu sudah mengirim uang
      koneksi.raw("count(*) FILTER (WHERE status IN ('berhasil', 'menunggu_konfirmasi')) > 0 AS ada_dibayar"),
    );
  const lunas = tagihan.status === 'lunas';
  return { ...tagihan, berlaku: lunas || bagian.ada_aktif, terkunci: lunas || bagian.ada_dibayar };
};

/**
 * Dipanggil di dalam transaksi pesanan baru (QR meja, waiters, pre-order yang dikirim), SETELAH kunjungan dikunci.
 * Tagihan terkunci -> 409. Tagihan berlaku yang belum dibayar -> bagian `menunggu` dibatalkan (dibuka ulang).
 * Mengembalikan tagihan yang baru saja dibuka ulang (untuk kabarkanTagihanDibukaUlang), atau null.
 */
export const bukaUlangTagihan = async (trx, idKunjungan) => {
  const tagihan = await bacaTagihanKunjungan(trx, idKunjungan, { kunci: true });
  if (!tagihan) return null;
  if (tagihan.status === 'lunas') throw HttpError.conflict(PESAN_TAGIHAN_LUNAS);
  if (tagihan.terkunci) throw HttpError.conflict(PESAN_SEBAGIAN_DIBAYAR);
  if (!tagihan.berlaku) return null; // sudah dibuka ulang oleh pesanan sebelumnya

  await trx('payments').where({ bill_id: tagihan.id, status: 'menunggu' }).update({ status: 'dibatalkan' });
  return tagihan;
};

/**
 * Kabar setelah transaksi selesai: kasir dan HP meja memuat ulang. Bentuk sama dengan tagihan:berubah lainnya,
 * dengan `bagian: []` (tidak ada yang bisa dibayar sampai tagihan diminta lagi). `meja` = nomor meja kunjungan.
 */
export const kabarkanTagihanDibukaUlang = (tagihan, idKunjungan, meja) => {
  emitTo([ROOM_STAF.kasir, roomKunjungan(idKunjungan)], 'tagihan:berubah', {
    nomor: tagihan.nomor,
    meja,
    status: tagihan.status,
    terbayar: 0,
    sisa: tagihan.total,
    bagian: [],
  });
};
