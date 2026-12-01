/**
 * Stok porsi per ukuran menu (migration 013, keputusan tim 1 Des). Bukan stok bahan dan bukan prediksi stok.
 *
 * Aturan:
 *   - `menu_variants.stok` NULL = stok tidak dihitung (tanpa batas). Hanya ukuran yang diaktifkan yang dihitung.
 *   - Tingkat peringatan: sisa <= 15 `menipis`, <= 10 `rendah`, <= 5 `kritis`, 0 `habis` (warna berbeda di web).
 *   - Stok 0 -> ukuran itu otomatis `tersedia = false` (habis). Stok diisi lagi (aktifkan/tambah) -> `tersedia = true`.
 *   - Semua staf boleh melihat; yang boleh mengubah hanya dapur dan manager. Kurangi dan habiskan wajib beralasan.
 *   - Setiap perubahan dicatat di `stock_logs` (siapa, kapan, berapa, alasan).
 *   - Pelanggan tidak pernah melihat angka stok.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { KATEGORI, kabarkanKetersediaan } from './menu.service.js';

/** Batas peringatan, dari besar ke kecil */
export const BATAS_STOK = Object.freeze({ menipis: 15, rendah: 10, kritis: 5 });

/** Tingkat peringatan sisa stok, atau null kalau stok tidak dihitung */
export const tingkatStok = (stok) => {
  if (stok === null || stok === undefined) return null;
  if (stok === 0) return 'habis';
  if (stok <= BATAS_STOK.kritis) return 'kritis';
  if (stok <= BATAS_STOK.rendah) return 'rendah';
  if (stok <= BATAS_STOK.menipis) return 'menipis';
  return 'aman';
};

const URUTAN_KATEGORI = new Map(KATEGORI.map((k, i) => [k.kategori, i]));

const kueriVarian = (koneksi = db) =>
  koneksi('menu_variants as v')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .select(
      'v.id',
      'v.menu_item_id',
      'm.nama as nama_menu',
      'm.kategori',
      'v.nama as nama_varian',
      'v.harga',
      'v.stok',
      'v.tersedia',
      'm.tersedia as menu_tersedia',
      'v.aktif',
      'm.aktif as menu_aktif',
    );

const bentukStok = (v) => ({
  menu_variant_id: v.id,
  menu_item_id: v.menu_item_id,
  nama_menu: v.nama_menu,
  nama_varian: v.nama_varian,
  kategori: v.kategori,
  stok: v.stok,
  tingkat: tingkatStok(v.stok),
  // Bisa dipesan pelanggan sekarang (menu dan ukuran sama-sama tersedia)
  tersedia: v.tersedia && v.menu_tersedia,
});

/**
 * GET /stock: ukuran menu yang stoknya dihitung (atau semua ukuran yang dijual dengan ?semua=true, untuk memilih
 * ukuran yang mau dihitung). Urut kategori, nama menu, harga. `ringkasan` = jumlah per tingkat.
 */
export const daftarStok = async ({ semua = false } = {}) => {
  const baris = await kueriVarian()
    .where('v.aktif', true)
    .where('m.aktif', true)
    .modify((q) => {
      if (!semua) q.whereNotNull('v.stok');
    });
  baris.sort(
    (a, b) =>
      (URUTAN_KATEGORI.get(a.kategori) ?? 99) - (URUTAN_KATEGORI.get(b.kategori) ?? 99) ||
      a.nama_menu.localeCompare(b.nama_menu, 'id') ||
      a.harga - b.harga,
  );
  const items = baris.map(bentukStok);
  const ringkasan = { dihitung: 0, aman: 0, menipis: 0, rendah: 0, kritis: 0, habis: 0 };
  for (const i of items) {
    if (i.tingkat === null) continue;
    ringkasan.dihitung += 1;
    ringkasan[i.tingkat] += 1;
  }
  return { items, ringkasan };
};

const PESAN_BELUM_DIHITUNG = 'Stok ukuran menu ini belum dihitung';

/**
 * PATCH /stock/:id (dapur, manager). aksi:
 *   aktifkan { jumlah >= 0 }  mulai menghitung stok ukuran ini
 *   nonaktifkan               berhenti menghitung (stok kosong lagi, tanpa batas)
 *   tambah { jumlah >= 1, alasan? }
 *   kurangi { jumlah >= 1, alasan }   tidak boleh melebihi sisa
 *   habiskan { alasan }               langsung 0 (mis. dagingnya busuk)
 * Mengembalikan baris stok terbaru. Ketersediaan yang berubah dikabarkan lewat menu:ketersediaan.
 */
export const ubahStok = async (id, { aksi, jumlah, alasan }, user) => {
  const { lama, baru } = await db.transaction(async (trx) => {
    const lama = await kueriVarian(trx).where('v.id', id).forUpdate('v').first();
    if (!lama) throw HttpError.notFound('Ukuran menu tidak ditemukan');
    if (!lama.aktif || !lama.menu_aktif) throw HttpError.conflict('Menu ini sudah tidak dijual');

    const dihitung = lama.stok !== null;
    if (aksi === 'aktifkan' && dihitung) throw HttpError.conflict('Stok ukuran menu ini sudah dihitung');
    if (aksi !== 'aktifkan' && !dihitung) throw HttpError.conflict(PESAN_BELUM_DIHITUNG);

    let stokBaru;
    let perubahan;
    if (aksi === 'aktifkan') [stokBaru, perubahan] = [jumlah, jumlah];
    else if (aksi === 'nonaktifkan') [stokBaru, perubahan] = [null, 0];
    else if (aksi === 'tambah') [stokBaru, perubahan] = [lama.stok + jumlah, jumlah];
    else if (aksi === 'kurangi') {
      if (jumlah > lama.stok) throw HttpError.conflict(`Stok ${lama.nama_menu} (${lama.nama_varian}) tinggal ${lama.stok}`);
      [stokBaru, perubahan] = [lama.stok - jumlah, -jumlah];
    } else [stokBaru, perubahan] = [0, -lama.stok]; // habiskan

    // Stok 0 -> habis otomatis; diisi (aktifkan/tambah) -> bisa dipesan lagi. Kurangi yang masih > 0 tidak mengubah
    let tersedia = lama.tersedia;
    if (stokBaru === 0) tersedia = false;
    else if (stokBaru > 0 && ['aktifkan', 'tambah'].includes(aksi)) tersedia = true;

    await trx('menu_variants').where({ id }).update({ stok: stokBaru, tersedia, updated_at: trx.fn.now() });
    await trx('stock_logs').insert({
      menu_variant_id: id,
      jenis: aksi,
      perubahan,
      stok_setelah: stokBaru,
      alasan: alasan || null,
      dibuat_oleh: user.id,
      peran: user.peran,
    });
    const baru = await kueriVarian(trx).where('v.id', id).first();
    return { lama, baru };
  });

  if (baru.tersedia !== lama.tersedia) await kabarkanKetersediaan(baru.menu_item_id);
  return bentukStok(baru);
};

/** GET /stock/logs: riwayat perubahan stok, terbaru di atas. Filter satu ukuran menu dan/atau satu tanggal (WIB) */
export const riwayatStok = async ({ menu_variant_id: idVarian, tanggal, page, limit }) => {
  const dasar = db('stock_logs as l')
    .join('menu_variants as v', 'v.id', 'l.menu_variant_id')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .leftJoin('users as u', 'u.id', 'l.dibuat_oleh')
    .modify((q) => {
      if (idVarian) q.where('l.menu_variant_id', idVarian);
      if (tanggal) q.whereRaw("(l.created_at AT TIME ZONE 'Asia/Jakarta')::date = ?", [tanggal]);
    });
  const [{ total }] = await dasar.clone().count('* as total');
  const baris = await dasar
    .clone()
    .orderBy([{ column: 'l.created_at', order: 'desc' }, { column: 'l.id', order: 'desc' }])
    .limit(limit)
    .offset((page - 1) * limit)
    .select('l.*', 'm.nama as nama_menu', 'v.nama as nama_varian', 'u.nama as nama_staf');
  return {
    items: baris.map((l) => ({
      id: l.id,
      waktu: l.created_at,
      menu_variant_id: l.menu_variant_id,
      nama_menu: l.nama_menu,
      nama_varian: l.nama_varian,
      jenis: l.jenis,
      perubahan: l.perubahan,
      stok_setelah: l.stok_setelah,
      alasan: l.alasan,
      peran: l.peran,
      oleh: l.nama_staf ?? null,
      order_id: l.order_id,
    })),
    meta: { page, limit, total: Number(total) },
  };
};
