/**
 * Menu digital (tabel `menu_items` + `menu_variants`, kontrak API kelompok E) dan rekomendasi menu
 * (kelompok F `POST /public/recommendations`, diteruskan ke layanan AI `POST /ai/recommend` milik Devario).
 *
 * Satu varian BISA DIPESAN jika menu dan varian sama-sama `aktif` dan `tersedia`. Menu bisa dipesan kalau
 * menunya aktif + tersedia dan minimal satu variannya bisa dipesan. Frontend cukup membaca `bisa_dipesan`.
 *
 * Tandai habis (`tersedia`):
 *   PATCH /menu/:id/availability           semua ukuran sekaligus (contoh: belut habis)
 *   PATCH /menu-variants/:id/availability  satu ukuran (contoh: Bakakak Besar habis)
 * Keduanya mengirim event `menu:ketersediaan` ke room menu (pelanggan), waiters, dan kitchen.
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_MENU, ROOM_STAF } from '../realtime/socket.js';

export const KATEGORI = [
  { kategori: 'makanan', label: 'Makanan' },
  { kategori: 'sambel', label: 'Sambel' },
  { kategori: 'cemilan', label: 'Cemilan' },
  { kategori: 'aneka_gorengan', label: 'Aneka Gorengan' },
  { kategori: 'minuman', label: 'Minuman' },
];

const BATAS_WAKTU_AI_MS = 3000;
const MAKS_REKOMENDASI = 5;
/** Cadangan kalau AI mati / lambat / jawabannya tidak sesuai kontrak: lima menu favorit dari PIC */
const FAVORIT_PIC = ['Bakakak Ayam Kampung', 'Nila Bakar', 'Cobek Belut', 'Karedok', 'Nila Cobek'];

// ---------- Membaca menu ----------

/** Semua menu (dan variannya) beserta bisa_dipesan. Mengembalikan daftar menu, urut andalan lalu nama */
const bacaMenu = async ({ semua = false, kategori, cari, tag } = {}, koneksi = db) => {
  const menu = await koneksi('menu_items')
    .modify((q) => {
      if (!semua) q.where({ aktif: true });
      if (kategori) q.where({ kategori });
      if (cari) q.where((w) => w.whereILike('nama', `%${cari}%`).orWhereILike('deskripsi', `%${cari}%`));
      if (tag?.length) q.whereRaw('tag @> ?::text[]', [tag]);
    })
    .orderBy([{ column: 'andalan', order: 'desc' }, { column: 'nama' }]);

  const varian = menu.length
    ? await koneksi('menu_variants')
        .whereIn(
          'menu_item_id',
          menu.map((m) => m.id),
        )
        .modify((q) => {
          if (!semua) q.where({ aktif: true });
        })
        .orderBy([{ column: 'harga' }, { column: 'id' }])
    : [];

  const varianPerMenu = new Map();
  for (const v of varian) {
    if (!varianPerMenu.has(v.menu_item_id)) varianPerMenu.set(v.menu_item_id, []);
    varianPerMenu.get(v.menu_item_id).push(v);
  }
  return menu.map((m) => ({ ...m, varian: varianPerMenu.get(m.id) ?? [] }));
};

const varianBisaDipesan = (m, v) => m.aktif && m.tersedia && v.aktif && v.tersedia;

/** Bentuk satu menu untuk pelanggan (dan staf, dengan field tambahan) */
const bentukMenu = (m, { staf = false } = {}) => {
  const varian = m.varian.map((v) => ({
    id: v.id,
    nama: v.nama,
    harga: v.harga,
    tersedia: v.tersedia,
    bisa_dipesan: varianBisaDipesan(m, v),
    ...(staf && { aktif: v.aktif }),
  }));
  const hargaAktif = m.varian.filter((v) => v.aktif).map((v) => v.harga);
  return {
    id: m.id,
    nama: m.nama,
    kategori: m.kategori,
    deskripsi: m.deskripsi,
    satuan: m.satuan,
    tag: m.tag,
    andalan: m.andalan,
    foto_url: m.foto_url,
    tersedia: m.tersedia,
    bisa_dipesan: varian.some((v) => v.bisa_dipesan),
    harga_mulai: hargaAktif.length ? Math.min(...hargaAktif) : null,
    varian,
    ...(staf && { aktif: m.aktif, kelas_masak: m.kelas_masak }),
  };
};

/** GET /public/menu dan GET /menu: dikelompokkan per kategori (urutan tetap) */
export const daftarMenu = async ({ kategori, cari, tag, staf = false, semua = false } = {}) => {
  const menu = await bacaMenu({ semua: staf && semua, kategori, cari, tag });
  const { diperbarui } = await db
    .select(
      db.raw(
        'greatest((SELECT max(updated_at) FROM menu_items), (SELECT max(updated_at) FROM menu_variants)) AS diperbarui',
      ),
    )
    .first();

  return {
    kategori: KATEGORI.map(({ kategori: k, label }) => ({
      kategori: k,
      label,
      items: menu.filter((m) => m.kategori === k).map((m) => bentukMenu(m, { staf })),
    })).filter((k) => k.items.length > 0),
    diperbarui,
  };
};

// ---------- Tandai habis ----------

/** Isi event menu:ketersediaan (kontrak "Daftar event") */
const kabarkanKetersediaan = async (idMenu, koneksi = db) => {
  const [m] = await bacaMenuDenganId(idMenu, koneksi);
  const isi = bentukMenu(m);
  emitTo([ROOM_MENU, ROOM_STAF.waiters, ROOM_STAF.dapur], 'menu:ketersediaan', {
    menu_item_id: isi.id,
    tersedia: isi.tersedia,
    bisa_dipesan: isi.bisa_dipesan,
    varian: isi.varian.map(({ id, tersedia, bisa_dipesan }) => ({ id, tersedia, bisa_dipesan })),
  });
};

const bacaMenuDenganId = async (id, koneksi = db) => {
  const m = await koneksi('menu_items').where({ id }).first();
  if (!m) return [];
  const varian = await koneksi('menu_variants').where({ menu_item_id: id, aktif: true }).orderBy([{ column: 'harga' }, { column: 'id' }]);
  return [{ ...m, varian }];
};

/** PATCH /menu/:id/availability { tersedia } : semua ukuran sekaligus */
export const ubahKetersediaanMenu = async (id, tersedia) => {
  const m = await db('menu_items').where({ id }).first();
  if (!m) throw HttpError.notFound('Menu tidak ditemukan');
  if (!m.aktif) throw HttpError.conflict('Menu ini sudah tidak dijual');
  const [baru] = await db('menu_items').where({ id }).update({ tersedia }).returning(['id', 'nama', 'tersedia']);
  await kabarkanKetersediaan(id);
  return baru;
};

/** PATCH /menu-variants/:id/availability { tersedia } : satu ukuran */
export const ubahKetersediaanVarian = async (id, tersedia) => {
  const v = await db('menu_variants as v')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .where('v.id', id)
    .first('v.id', 'v.nama', 'v.aktif', 'v.menu_item_id', 'm.nama as menu', 'm.aktif as menu_aktif');
  if (!v) throw HttpError.notFound('Ukuran menu tidak ditemukan');
  if (!v.aktif || !v.menu_aktif) throw HttpError.conflict('Menu ini sudah tidak dijual');
  await db('menu_variants').where({ id }).update({ tersedia });
  await kabarkanKetersediaan(v.menu_item_id);
  return { id: v.id, menu: v.menu, nama: v.nama, tersedia };
};

// ---------- Rekomendasi ----------

/** Jawaban AI yang sah: array berisi { menu_item_id, menu_variant_id, alasan, skor } */
const rekomendasiSah = (r) =>
  r &&
  Number.isInteger(r.menu_item_id) &&
  Number.isInteger(r.menu_variant_id) &&
  typeof r.alasan === 'string' &&
  typeof r.skor === 'number';

const tanyaAi = async (masukan) => {
  const res = await fetch(`${env.aiServiceUrl}/ai/recommend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': env.aiServiceApiKey },
    body: JSON.stringify(masukan),
    signal: AbortSignal.timeout(BATAS_WAKTU_AI_MS),
  });
  if (!res.ok) throw new Error(`layanan AI menjawab ${res.status}`);
  const jawaban = await res.json();
  if (!Array.isArray(jawaban?.rekomendasi)) throw new Error('jawaban layanan AI tidak sesuai kontrak');
  return jawaban;
};

/**
 * POST /public/recommendations. Semua masukan opsional:
 *   { jumlah_orang, keranjang: [id varian], preferensi: [tag], budget_per_orang }
 * Mengembalikan { rekomendasi: [...maks 5], sumber: 'ai' | 'cadangan', model_versi }.
 * Saran yang habis, di luar menu yang tersedia, atau sudah ada di keranjang selalu dibuang.
 */
export const rekomendasiMenu = async ({ jumlah_orang: jumlahOrang = 1, keranjang = [], preferensi = [], budget_per_orang: budget } = {}) => {
  const semuaMenu = await bacaMenu();
  // Hanya varian yang bisa dipesan yang dikirim ke AI dan boleh direkomendasikan
  const tersedia = semuaMenu
    .map((m) => ({ ...m, varian: m.varian.filter((v) => varianBisaDipesan(m, v)) }))
    .filter((m) => m.varian.length > 0);
  const varianKe = new Map(tersedia.flatMap((m) => m.varian.map((v) => [v.id, { menu: m, varian: v }])));

  const isiKeranjang = keranjang.map((id) => varianKe.get(id)).filter(Boolean);
  const menuDiKeranjang = new Set(isiKeranjang.map((x) => x.menu.id));

  const bentukSaran = ({ menu, varian, alasan, skor }) => ({
    menu_item_id: menu.id,
    menu_variant_id: varian.id,
    nama: menu.nama,
    varian: varian.nama,
    harga: varian.harga,
    foto_url: menu.foto_url,
    alasan,
    skor,
  });

  try {
    const jawaban = await tanyaAi({
      jumlah_orang: jumlahOrang,
      keranjang: isiKeranjang.map(({ menu, varian }) => ({ menu_item_id: menu.id, menu_variant_id: varian.id, jumlah: 1 })),
      preferensi,
      budget_per_orang: budget ?? null,
      waktu: new Date().toISOString(),
      menu_tersedia: tersedia.map((m) => ({
        menu_item_id: m.id,
        nama: m.nama,
        kategori: m.kategori,
        tag: m.tag,
        varian: m.varian.map((v) => ({ id: v.id, nama: v.nama, harga: v.harga })),
      })),
    });
    const dipakai = new Set();
    const saran = [];
    for (const r of jawaban.rekomendasi) {
      if (!rekomendasiSah(r)) continue;
      const x = varianKe.get(r.menu_variant_id);
      // id di luar menu_tersedia, varian milik menu lain, sudah di keranjang, atau dobel -> dibuang
      if (!x || x.menu.id !== r.menu_item_id || menuDiKeranjang.has(x.menu.id) || dipakai.has(x.menu.id)) continue;
      dipakai.add(x.menu.id);
      saran.push(bentukSaran({ ...x, alasan: r.alasan.slice(0, 200), skor: r.skor }));
      if (saran.length === MAKS_REKOMENDASI) break;
    }
    return { rekomendasi: saran, sumber: 'ai', model_versi: String(jawaban.model_versi ?? '') };
  } catch (err) {
    if (!env.isTest) console.warn(`[rekomendasi] memakai cadangan: ${err.message}`);
  }

  // Cadangan: favorit PIC yang masih bisa dipesan, ukuran termurah, sesuai budget kalau diisi
  const saran = FAVORIT_PIC.map((nama) => tersedia.find((m) => m.nama === nama))
    .filter((m) => m && !menuDiKeranjang.has(m.id))
    .map((m) => ({ menu: m, varian: m.varian[0] })) // varian sudah urut harga termurah
    .filter(({ varian }) => !budget || varian.harga <= budget * jumlahOrang)
    .slice(0, MAKS_REKOMENDASI)
    .map((x) => bentukSaran({ ...x, alasan: 'Menu favorit pelanggan Warung Pengkolan Jati', skor: 0.5 }));
  return { rekomendasi: saran, sumber: 'cadangan', model_versi: null };
};
