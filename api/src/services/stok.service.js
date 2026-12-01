/**
 * Stok porsi per ukuran menu (migration 013, keputusan tim 1 Des). Bukan stok bahan dan bukan prediksi stok.
 *
 * Aturan:
 *   - `menu_variants.stok` NULL = stok tidak dihitung (tanpa batas). Hanya ukuran yang diaktifkan yang dihitung.
 *   - Tingkat peringatan: sisa <= 15 `menipis`, <= 10 `rendah`, <= 5 `kritis`, 0 `habis` (warna berbeda di web).
 *   - Stok 0 -> ukuran itu otomatis `tersedia = false` (habis). Stok diisi lagi (aktifkan/tambah) -> `tersedia = true`.
 *   - Berhenti dihitung (nonaktifkan) = tanpa batas: kalau stoknya sedang 0, ukuran itu bisa dipesan lagi (1 Des).
 *     Habis yang ditandai manual saat stok masih ada tidak diubah.
 *   - Semua staf boleh melihat; yang boleh mengubah hanya dapur dan manager. Kurangi dan habiskan wajib beralasan.
 *   - Setiap perubahan dicatat di `stock_logs` (siapa, kapan, berapa, alasan).
 *   - Pelanggan tidak pernah melihat angka stok.
 *   - Real-time: `stok:berubah` ke semua staf; `stok:peringatan` ke dapur dan manager saat stok turun menyentuh
 *     <= 5 (kritis) atau 0 (habis), sekali per lewat batas (tingkat 15 dan 10 cukup ditandai warna di web).
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_MANAGER, ROOM_STAF } from '../realtime/socket.js';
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

    // Stok 0 -> habis otomatis; diisi (aktifkan/tambah) -> bisa dipesan lagi. Kurangi yang masih > 0 tidak mengubah.
    // Berhenti dihitung saat stok 0 -> tanpa batas, jadi bisa dipesan lagi
    let tersedia = lama.tersedia;
    if (stokBaru === 0) tersedia = false;
    else if (stokBaru > 0 && ['aktifkan', 'tambah'].includes(aksi)) tersedia = true;
    else if (aksi === 'nonaktifkan' && lama.stok === 0) tersedia = true;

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

  await kabarkanStok({
    menuBerubah: new Set(baru.tersedia !== lama.tersedia ? [baru.menu_item_id] : []),
    perubahan: [{ menu_variant_id: baru.id, sebelum: lama.stok, sesudah: baru.stok }],
  });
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

// ------------------------------------------------------------------ stok dan pesanan (dipanggil dalam transaksi)

const namaUkuran = (b) => (b.nama_varian === 'Reguler' ? b.nama_menu : `${b.nama_menu} (${b.nama_varian})`);

/**
 * Kunci ukuran menu yang akan dipesan (FOR UPDATE, urut id). Dipanggil SEBELUM menu diperiksa dan stok dikurangi,
 * supaya dua pesanan bersamaan untuk porsi terakhir bergiliran (yang kedua melihat stok yang sudah berkurang) dan
 * tidak saling menunggu.
 */
export const kunciUkuranMenu = async (trx, idVarian) => {
  const ids = [...new Set(idVarian)].sort((a, b) => a - b);
  if (ids.length > 0) await trx('menu_variants').whereIn('id', ids).orderBy('id').forUpdate().select('id');
};

/**
 * Pesanan masuk dapur: kurangi stok ukuran yang dihitung. `baris` = isi pesanan
 * [{ id?, menu_variant_id, jumlah, nama_menu, nama_varian }] (urutan = items[i]). `id` hanya untuk pre-order (baris
 * yang sudah tersimpan): ikut di error sebagai `order_item_id` supaya waiters bisa membatalkan baris itu.
 * Melebihi sisa -> 409 dengan daftar per baris; pelanggan tidak diberi angka stok, staf diberi.
 * `pelaku` = { id (akun staf atau null), peran }. Mengembalikan { menuBerubah: Set menu_item_id yang ketersediaannya
 * berubah (stok jadi 0), perubahan: [{ menu_variant_id, sebelum, sesudah }] } untuk kabar dan peringatan.
 */
export const kurangiStokPesanan = async (trx, idPesanan, baris, pelaku) => {
  const perVarian = new Map();
  for (const b of baris) perVarian.set(b.menu_variant_id, (perVarian.get(b.menu_variant_id) ?? 0) + b.jumlah);
  const varian = await trx('menu_variants')
    .whereIn('id', [...perVarian.keys()])
    .whereNotNull('stok')
    .select('id', 'menu_item_id', 'stok', 'tersedia');
  const hasil = { menuBerubah: new Set(), perubahan: [] };
  if (varian.length === 0) return hasil;

  const stokPer = new Map(varian.map((v) => [v.id, v]));
  const kurang = baris
    .map((b, i) => {
      const v = stokPer.get(b.menu_variant_id);
      if (!v || perVarian.get(v.id) <= v.stok) return null;
      const message =
        pelaku.peran === 'pelanggan' ? `${namaUkuran(b)} tinggal sedikit, kurangi jumlahnya` : `${namaUkuran(b)} tinggal ${v.stok}`;
      return { field: `items[${i}]`, message, ...(b.id && { order_item_id: b.id }) };
    })
    .filter(Boolean);
  if (kurang.length > 0) throw HttpError.conflict('Stok beberapa menu tidak cukup', kurang);

  for (const v of varian) {
    const jumlah = perVarian.get(v.id);
    if (jumlah === 0) continue; // semua baris ukuran ini sudah dibatalkan (pre-order)
    const sesudah = v.stok - jumlah;
    const tersedia = sesudah === 0 ? false : v.tersedia;
    await trx('menu_variants').where({ id: v.id }).update({ stok: sesudah, tersedia, updated_at: trx.fn.now() });
    await trx('stock_logs').insert({
      menu_variant_id: v.id,
      jenis: 'pesanan',
      perubahan: -jumlah,
      stok_setelah: sesudah,
      order_id: idPesanan,
      dibuat_oleh: pelaku.id ?? null,
      peran: pelaku.peran,
    });
    if (tersedia !== v.tersedia) hasil.menuBerubah.add(v.menu_item_id);
    hasil.perubahan.push({ menu_variant_id: v.id, sebelum: v.stok, sesudah });
  }
  return hasil;
};

/**
 * Menu atau pesanan dibatalkan: stok ukuran yang dihitung kembali (keputusan tim 1 Des: makanan yang batal atau tidak
 * terkirim biasanya diberikan ke tamu lain). `items` = [{ id, menu_variant_id, jumlah }]. Stok yang tadinya 0 ->
 * ukuran itu bisa dipesan lagi. Bentuk hasil sama dengan kurangiStokPesanan.
 */
export const kembalikanStokBatal = async (trx, idPesanan, items, pelaku) => {
  const hasil = { menuBerubah: new Set(), perubahan: [] };
  if (items.length === 0) return hasil;
  await kunciUkuranMenu(
    trx,
    items.map((i) => i.menu_variant_id),
  );
  const varian = await trx('menu_variants')
    .whereIn('id', [...new Set(items.map((i) => i.menu_variant_id))])
    .whereNotNull('stok')
    .select('id', 'menu_item_id', 'stok', 'tersedia');
  const stokPer = new Map(varian.map((v) => [v.id, { ...v, awal: v.stok, tersediaAwal: v.tersedia }]));

  for (const item of items) {
    const v = stokPer.get(item.menu_variant_id);
    if (!v) continue;
    v.stok += item.jumlah;
    // Habis karena stok 0 -> bisa dipesan lagi. Habis yang ditandai manual (stok masih ada) tidak diubah
    if (v.awal === 0) v.tersedia = true;
    await trx('stock_logs').insert({
      menu_variant_id: v.id,
      jenis: 'batal',
      perubahan: item.jumlah,
      stok_setelah: v.stok,
      order_id: idPesanan,
      order_item_id: item.id,
      dibuat_oleh: pelaku.id ?? null,
      peran: pelaku.peran,
    });
  }
  for (const v of stokPer.values()) {
    if (v.stok === v.awal) continue;
    await trx('menu_variants').where({ id: v.id }).update({ stok: v.stok, tersedia: v.tersedia, updated_at: trx.fn.now() });
    if (v.tersedia !== v.tersediaAwal) hasil.menuBerubah.add(v.menu_item_id);
    hasil.perubahan.push({ menu_variant_id: v.id, sebelum: v.awal, sesudah: v.stok });
  }
  return hasil;
};

const SEMUA_STAF = Object.values(ROOM_STAF);

/**
 * Peringatan untuk satu perubahan: 'habis' saat turun ke 0, 'kritis' saat turun menyentuh <= 5, selain itu null.
 * Stok yang baru mulai dihitung (sebelumnya null) dianggap turun dari tak terbatas.
 */
export const peringatanStok = (sebelum, sesudah) => {
  if (sesudah === null || sesudah === undefined) return null;
  const awal = sebelum ?? Infinity;
  if (sesudah === 0 && awal > 0) return 'habis';
  if (sesudah > 0 && sesudah <= BATAS_STOK.kritis && awal > BATAS_STOK.kritis) return 'kritis';
  return null;
};

/**
 * Kabar setelah transaksi selesai. `hasil` = { menuBerubah, perubahan } dari fungsi stok di atas:
 *   - menu:ketersediaan untuk menu yang jadi habis / tersedia lagi (pelanggan, waiters, dapur)
 *   - stok:berubah { items } ke semua staf (bentuk sama dengan GET /stock)
 *   - stok:peringatan { ...item, peringatan } ke dapur dan manager saat lewat batas kritis atau habis
 */
export const kabarkanStok = async ({ menuBerubah = new Set(), perubahan = [] } = {}) => {
  for (const idMenu of menuBerubah) await kabarkanKetersediaan(idMenu);
  if (perubahan.length === 0) return;

  const baris = await kueriVarian().whereIn(
    'v.id',
    perubahan.map((p) => p.menu_variant_id),
  );
  const perId = new Map(baris.map((b) => [b.id, bentukStok(b)]));
  emitTo([...SEMUA_STAF, ROOM_MANAGER], 'stok:berubah', { items: [...perId.values()] });

  for (const p of perubahan) {
    const peringatan = peringatanStok(p.sebelum, p.sesudah);
    const item = perId.get(p.menu_variant_id);
    if (peringatan && item) emitTo([ROOM_STAF.dapur, ROOM_MANAGER], 'stok:peringatan', { ...item, peringatan });
  }
};
