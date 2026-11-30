/**
 * Menu (tabel `menu_items` + `menu_variants`, kontrak API kelompok E).
 *
 * Aturan:
 *   - Satu varian BISA DIPESAN jika menu dan varian sama-sama `aktif` dan `tersedia`.
 *     Menu bisa dipesan jika menunya aktif dan tersedia, dan minimal satu variannya bisa dipesan.
 *     Frontend cukup membaca field `bisa_dipesan`.
 *   - `tersedia = false` = habis sementara (dapur/waiters/manager). `aktif = false` = tidak dijual lagi (manager).
 *   - Pelanggan hanya melihat menu dan varian aktif. Menu habis TETAP dikirim (bisa_dipesan: false).
 *   - Dikelompokkan per kategori dengan urutan tetap, menu andalan di atas lalu urut nama.
 *   - Perubahan ketersediaan dikabarkan lewat event menu:ketersediaan (room menu, waiters, kitchen).
 *   - `terlaris` (best seller, 30 Nov): lihat bacaMenuTerlaris.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_MENU, ROOM_STAF } from '../realtime/socket.js';

/** Urutan dan label kategori di menu pelanggan */
export const KATEGORI = [
  { kategori: 'makanan', label: 'Makanan' },
  { kategori: 'sambel', label: 'Sambel' },
  { kategori: 'cemilan', label: 'Cemilan' },
  { kategori: 'aneka_gorengan', label: 'Aneka Gorengan' },
  { kategori: 'minuman', label: 'Minuman' },
];

const ROOM_KETERSEDIAAN = [ROOM_MENU, ROOM_STAF.waiters, ROOM_STAF.dapur];

/** % dan _ di kata kunci dicari sebagai huruf biasa, bukan wildcard LIKE */
const amankanLike = (teks) => teks.replace(/[\\%_]/g, (c) => `\\${c}`);

const varianBisaDipesan = (menu, varian) => menu.aktif && menu.tersedia && varian.aktif && varian.tersedia;

/** Best seller awal dari PIC (docs/info-pic.md no. 8), dipakai selama data penjualan belum cukup */
export const TERLARIS_AWAL = ['Bakakak Ayam Kampung', 'Nila Bakar', 'Cimplung', 'Ayam Goreng Bawang'];
export const JUMLAH_TERLARIS = 4;
export const HARI_TERLARIS = 30;
/** Minimal pesanan dalam HARI_TERLARIS hari supaya peringkat dari penjualan dianggap cukup */
export const MIN_PESANAN_TERLARIS = 30;

/**
 * Id menu yang mendapat tanda `terlaris` (jempol best seller, keputusan tim 30 Nov):
 * JUMLAH_TERLARIS menu dengan porsi terjual terbanyak dalam HARI_TERLARIS hari terakhir, dihitung dari pesanan yang
 * sudah masuk dapur (pre-order yang belum dikirim tidak dihitung) tanpa pesanan dan menu yang dibatalkan.
 * Kalau pesanan dalam rentang itu kurang dari MIN_PESANAN_TERLARIS, dipakai TERLARIS_AWAL dari PIC.
 */
export const bacaMenuTerlaris = async () => {
  const sejak = db.raw(`now() - make_interval(days => ${HARI_TERLARIS})`);
  const { jumlah } = await db('orders')
    .whereNot('status', 'dibatalkan')
    .where('waktu_masuk_dapur', '>=', sejak)
    .first(db.raw('count(*)::int AS jumlah'));

  if (jumlah < MIN_PESANAN_TERLARIS) {
    const awal = await db('menu_items').whereIn('nama', TERLARIS_AWAL).select('id');
    return new Set(awal.map((m) => m.id));
  }

  const teratas = await db('order_items as oi')
    .join('orders as o', 'o.id', 'oi.order_id')
    .join('menu_variants as v', 'v.id', 'oi.menu_variant_id')
    .whereNot('o.status', 'dibatalkan')
    .where('o.waktu_masuk_dapur', '>=', sejak)
    .where('oi.dibatalkan', false)
    .groupBy('v.menu_item_id')
    .orderBy([{ column: 'terjual', order: 'desc' }, { column: 'v.menu_item_id' }])
    .limit(JUMLAH_TERLARIS)
    .select('v.menu_item_id', db.raw('sum(oi.jumlah)::int AS terjual'));
  return new Set(teratas.map((m) => m.menu_item_id));
};

/**
 * Bentuk satu menu. `varian` = varian yang ikut ditampilkan (sudah tersaring aktif untuk pelanggan).
 * bisa_dipesan dan harga_mulai hanya menghitung varian aktif.
 */
const bentukMenu = (menu, varian, untukStaf, terlaris = new Set()) => {
  const varianAktif = varian.filter((v) => v.aktif);
  const harga = varianAktif.map((v) => v.harga);
  return {
    id: menu.id,
    nama: menu.nama,
    kategori: menu.kategori,
    deskripsi: menu.deskripsi,
    satuan: menu.satuan,
    tag: menu.tag,
    andalan: menu.andalan,
    terlaris: terlaris.has(menu.id),
    foto_url: menu.foto_url,
    tersedia: menu.tersedia,
    bisa_dipesan: menu.aktif && menu.tersedia && varianAktif.some((v) => varianBisaDipesan(menu, v)),
    harga_mulai: harga.length > 0 ? Math.min(...harga) : null,
    ...(untukStaf && { aktif: menu.aktif, kelas_masak: menu.kelas_masak }),
    varian: varian.map((v) => ({
      id: v.id,
      nama: v.nama,
      harga: v.harga,
      tersedia: v.tersedia,
      bisa_dipesan: varianBisaDipesan(menu, v),
      ...(untukStaf && { aktif: v.aktif }),
    })),
  };
};

/**
 * Baca menu beserta variannya.
 * semua = true: termasuk menu dan varian yang tidak dijual lagi (hanya untuk staf, ?aktif=semua).
 */
const bacaMenu = async ({ kategori, cari, tag, semua = false, idMenu } = {}) => {
  const menu = await db('menu_items')
    .modify((q) => {
      if (!semua) q.where('aktif', true);
      if (idMenu) q.where('id', idMenu);
      if (kategori) q.where({ kategori });
      if (tag) q.whereRaw('? = ANY(tag)', [tag]);
      if (cari) {
        const pola = `%${amankanLike(cari)}%`;
        q.where((b) => b.whereILike('nama', pola).orWhereILike('deskripsi', pola));
      }
    })
    .orderBy([{ column: 'andalan', order: 'desc' }, { column: 'nama' }]);

  const varian =
    menu.length === 0
      ? []
      : await db('menu_variants')
          .whereIn(
            'menu_item_id',
            menu.map((m) => m.id),
          )
          .modify((q) => {
            if (!semua) q.where('aktif', true);
          })
          .orderBy([{ column: 'harga' }, { column: 'id' }]);

  const varianPerMenu = new Map(menu.map((m) => [m.id, []]));
  for (const v of varian) varianPerMenu.get(v.menu_item_id).push(v);
  return menu.map((m) => ({ menu: m, varian: varianPerMenu.get(m.id) }));
};

/** Waktu perubahan menu terakhir (menu atau varian), supaya frontend tahu datanya sudah berubah */
const bacaWaktuDiperbarui = async () => {
  const { rows } = await db.raw(
    'SELECT greatest((SELECT max(updated_at) FROM menu_items), (SELECT max(updated_at) FROM menu_variants)) AS waktu',
  );
  return rows[0]?.waktu ?? null;
};

/**
 * GET /public/menu dan GET /menu.
 * untukStaf = true menambah field aktif dan kelas_masak, dan boleh membaca semua menu (?aktif=semua).
 */
export const daftarMenu = async ({ kategori, cari, tag, aktif } = {}, { untukStaf = false } = {}) => {
  const semua = untukStaf && aktif === 'semua';
  const [baris, diperbarui, terlaris] = await Promise.all([
    bacaMenu({ kategori, cari, tag, semua }),
    bacaWaktuDiperbarui(),
    bacaMenuTerlaris(),
  ]);

  // Pelanggan tidak melihat menu tanpa varian aktif (tidak mungkin dipesan)
  const items = baris
    .filter(({ varian }) => semua || varian.length > 0)
    .map(({ menu, varian }) => bentukMenu(menu, varian, untukStaf, terlaris));

  return {
    kategori: KATEGORI.map(({ kategori: kunci, label }) => ({
      kategori: kunci,
      label,
      items: items.filter((m) => m.kategori === kunci).map(({ kategori: _kategori, ...m }) => m),
    })).filter((k) => k.items.length > 0),
    diperbarui,
  };
};

/** Kirim menu:ketersediaan untuk satu menu (bentuk sesuai kontrak "Daftar event") */
const kabarkanKetersediaan = async (idMenu) => {
  const [baris] = await bacaMenu({ idMenu, semua: true });
  if (!baris) return;
  const menu = bentukMenu(baris.menu, baris.varian.filter((v) => v.aktif), false);
  emitTo(ROOM_KETERSEDIAAN, 'menu:ketersediaan', {
    menu_item_id: menu.id,
    tersedia: menu.tersedia,
    bisa_dipesan: menu.bisa_dipesan,
    varian: menu.varian.map(({ id, tersedia, bisa_dipesan: bisaDipesan }) => ({ id, tersedia, bisa_dipesan: bisaDipesan })),
  });
};

/** PATCH /menu/:id/availability: semua ukuran habis / ada lagi */
export const ubahKetersediaanMenu = async (id, tersedia) => {
  const menu = await db('menu_items').where({ id }).first('id', 'nama', 'aktif');
  if (!menu) throw HttpError.notFound('Menu tidak ditemukan');
  if (!menu.aktif) throw HttpError.conflict('Menu ini sudah tidak dijual');

  await db('menu_items').where({ id }).update({ tersedia });
  await kabarkanKetersediaan(id);
  return { id: menu.id, nama: menu.nama, tersedia };
};

/** PATCH /menu-variants/:id/availability: satu ukuran habis / ada lagi */
export const ubahKetersediaanVarian = async (id, tersedia) => {
  const varian = await db('menu_variants as v')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .where('v.id', id)
    .first('v.id', 'v.nama', 'v.aktif', 'v.menu_item_id', 'm.nama as menu', 'm.aktif as menu_aktif');
  if (!varian) throw HttpError.notFound('Varian tidak ditemukan');
  if (!varian.aktif || !varian.menu_aktif) throw HttpError.conflict('Menu ini sudah tidak dijual');

  await db('menu_variants').where({ id }).update({ tersedia });
  await kabarkanKetersediaan(varian.menu_item_id);
  return { id: varian.id, menu: varian.menu, nama: varian.nama, tersedia };
};

// ------------------------------------------------------------------ ubah menu (manager, kontrak kelompok E)

/** menu:diubah dikirim ke pelanggan yang membuka menu dan SEMUA staf, supaya daftar menu mereka dimuat ulang */
const ROOM_MENU_DIUBAH = [ROOM_MENU, ...Object.values(ROOM_STAF)];

/** Data menu staf terbaru (bentuk sama dengan item GET /menu, termasuk ukuran yang tidak dijual) */
const bacaMenuStaf = async (idMenu) => {
  const [baris] = await bacaMenu({ idMenu, semua: true });
  return { ...bentukMenu(baris.menu, baris.varian, true, await bacaMenuTerlaris()), kategori: baris.menu.kategori };
};

/**
 * Kabar setelah transaksi selesai. menu:diubah selalu; menu:ketersediaan juga kalau `aktif` ikut berubah,
 * karena itu mengubah bisa_dipesan (layar yang hanya mendengar menu:ketersediaan tetap benar).
 */
const kabarkanPerubahanMenu = async (idMenu, ubahAktif) => {
  const hasil = await bacaMenuStaf(idMenu);
  emitTo(ROOM_MENU_DIUBAH, 'menu:diubah', { menu_item_id: idMenu, diperbarui: await bacaWaktuDiperbarui() });
  if (ubahAktif) await kabarkanKetersediaan(idMenu);
  return hasil;
};

/** Teks kosong dari form ("") disimpan sebagai null untuk kolom yang boleh kosong */
const kosongJadiNull = (data, kolom) => {
  const hasil = { ...data };
  for (const k of kolom) if (hasil[k] === '') hasil[k] = null;
  return hasil;
};

/** Pelanggaran unik dari database (dua manager menyimpan nama yang sama bersamaan) -> 409 yang jelas */
const tanganiUnik = (err, pesan) => {
  if (err?.code === '23505') throw HttpError.conflict(pesan);
  throw err;
};

/**
 * PATCH /menu/:id. Hanya kolom yang dikirim yang diubah. Nama dibandingkan tanpa beda huruf besar-kecil,
 * supaya tidak ada dua menu yang terlihat kembar ("Nasi Liwet" dan "nasi liwet").
 */
export const ubahMenu = async (id, data) => {
  const isi = kosongJadiNull(data, ['deskripsi', 'satuan', 'foto_url']);
  try {
    await db.transaction(async (trx) => {
      const menu = await trx('menu_items').where({ id }).forUpdate().first('id');
      if (!menu) throw HttpError.notFound('Menu tidak ditemukan');
      if (isi.nama !== undefined) {
        const kembar = await trx('menu_items').whereRaw('lower(nama) = lower(?)', [isi.nama]).whereNot({ id }).first('id');
        if (kembar) throw HttpError.conflict('Nama menu sudah dipakai');
      }
      await trx('menu_items').where({ id }).update(isi);
    });
  } catch (err) {
    tanganiUnik(err, 'Nama menu sudah dipakai');
  }
  return kabarkanPerubahanMenu(id, isi.aktif !== undefined);
};

/**
 * PATCH /menu-variants/:id. Baris MENU dikunci dulu, jadi dua perubahan pada menu yang sama berjalan bergiliran:
 * dua manager yang mematikan dua ukuran terakhir bersamaan tidak bisa membuat menu tanpa ukuran aktif.
 * Harga baru tidak mengubah pesanan lama (harga disalin ke order_items saat memesan).
 */
export const ubahVarian = async (id, data) => {
  let idMenu;
  try {
    await db.transaction(async (trx) => {
      const awal = await trx('menu_variants').where({ id }).first('menu_item_id');
      if (!awal) throw HttpError.notFound('Varian tidak ditemukan');
      idMenu = awal.menu_item_id;
      await trx('menu_items').where({ id: idMenu }).forUpdate().first('id');
      const varian = await trx('menu_variants').where({ id }).first('id', 'aktif');

      if (data.nama !== undefined) {
        const kembar = await trx('menu_variants')
          .where({ menu_item_id: idMenu })
          .whereRaw('lower(nama) = lower(?)', [data.nama])
          .whereNot({ id })
          .first('id');
        if (kembar) throw HttpError.conflict('Nama varian sudah dipakai di menu ini');
      }
      if (data.aktif === false && varian.aktif) {
        const lainAktif = await trx('menu_variants').where({ menu_item_id: idMenu, aktif: true }).whereNot({ id }).first('id');
        if (!lainAktif) throw HttpError.conflict('Menu harus punya minimal 1 varian aktif');
      }
      await trx('menu_variants').where({ id }).update(data);
    });
  } catch (err) {
    tanganiUnik(err, 'Nama varian sudah dipakai di menu ini');
  }
  return kabarkanPerubahanMenu(idMenu, data.aktif !== undefined);
};
