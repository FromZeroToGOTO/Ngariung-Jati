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

/**
 * Bentuk satu menu. `varian` = varian yang ikut ditampilkan (sudah tersaring aktif untuk pelanggan).
 * bisa_dipesan dan harga_mulai hanya menghitung varian aktif.
 */
const bentukMenu = (menu, varian, untukStaf) => {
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
  const [baris, diperbarui] = await Promise.all([bacaMenu({ kategori, cari, tag, semua }), bacaWaktuDiperbarui()]);

  // Pelanggan tidak melihat menu tanpa varian aktif (tidak mungkin dipesan)
  const items = baris
    .filter(({ varian }) => semua || varian.length > 0)
    .map(({ menu, varian }) => bentukMenu(menu, varian, untukStaf));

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
