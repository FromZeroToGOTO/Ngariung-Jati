/**
 * Rekomendasi menu untuk keranjang pelanggan (POST /public/recommendations, kontrak "Kontrak layanan AI" no. 2).
 *
 * - Model milik Devario dipanggil lewat layanan AI (POST /ai/recommend, batas 3 detik).
 * - Backend memeriksa ulang jawaban AI: hanya menu yang BISA DIPESAN sekarang, belum ada di keranjang,
 *   tanpa menu ganda, maksimal 5. Id di luar menu_tersedia dibuang.
 * - "Fitur AI tidak pernah membuat endpoint gagal": AI mati / lambat / tidak memberi saran yang sah ->
 *   CADANGAN: paket umum (Nasi + Sambel Terasi + Karedok) kalau ada Bakakak di keranjang, lalu menu favorit PIC
 *   (Bakakak, Nila Bakar, Cobek Belut, Karedok, Nila Cobek), lalu menu andalan. Nanti diganti menu terlaris.
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';

const BATAS_WAKTU_AI_MS = 3000;
const JEDA_SETELAH_GAGAL_MS = 30_000;
const MAKS_SARAN = 5;
const MAKS_PANJANG_ALASAN = 120;

const MENU_FAVORIT = ['Bakakak Ayam Kampung', 'Nila Bakar', 'Cobek Belut', 'Karedok', 'Nila Cobek'];
const PAKET_BAKAKAK = ['Nasi', 'Sambel Terasi', 'Karedok'];

let waktuGagalTerakhir = 0;

/** Menu yang bisa dipesan sekarang, dengan ukuran yang bisa dipesan saja (bentuk menu_tersedia kontrak AI) */
const bacaMenuTersedia = async () => {
  const baris = await db('menu_variants as v')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .where({ 'm.aktif': true, 'm.tersedia': true, 'v.aktif': true, 'v.tersedia': true })
    .orderBy([{ column: 'm.nama' }, { column: 'v.harga' }, { column: 'v.id' }])
    .select('m.id as menu_item_id', 'm.nama', 'm.kategori', 'm.tag', 'm.andalan', 'v.id', 'v.nama as nama_varian', 'v.harga');

  const perMenu = new Map();
  for (const b of baris) {
    if (!perMenu.has(b.menu_item_id)) {
      perMenu.set(b.menu_item_id, {
        menu_item_id: b.menu_item_id,
        nama: b.nama,
        kategori: b.kategori,
        tag: b.tag,
        andalan: b.andalan,
        varian: [],
      });
    }
    perMenu.get(b.menu_item_id).varian.push({ id: b.id, nama: b.nama_varian, harga: b.harga });
  }
  return [...perMenu.values()];
};

const bentukSaran = (menu, varian, alasan) => ({
  menu_item_id: menu.menu_item_id,
  nama: menu.nama,
  menu_variant_id: varian.id,
  nama_varian: varian.nama,
  harga: varian.harga,
  alasan,
});

/** Saran cadangan tanpa AI. Ukuran yang dipilih = yang termurah */
const saranCadangan = (tersedia, idMenuDiKeranjang) => {
  const perNama = new Map(tersedia.map((m) => [m.nama, m]));
  const adaBakakak = [...idMenuDiKeranjang].some((id) => tersedia.find((m) => m.menu_item_id === id)?.nama === 'Bakakak Ayam Kampung');

  const calon = [
    ...(adaBakakak ? PAKET_BAKAKAK.map((nama) => [perNama.get(nama), 'Sering dipesan bersama Bakakak']) : []),
    ...MENU_FAVORIT.map((nama) => [perNama.get(nama), 'Favorit pelanggan']),
    ...tersedia.filter((m) => m.andalan).map((m) => [m, 'Menu andalan']),
  ];

  const hasil = [];
  const sudah = new Set(idMenuDiKeranjang);
  for (const [menu, alasan] of calon) {
    if (!menu || sudah.has(menu.menu_item_id)) continue;
    sudah.add(menu.menu_item_id);
    hasil.push(bentukSaran(menu, menu.varian[0], alasan));
    if (hasil.length === MAKS_SARAN) break;
  }
  return hasil;
};

/** Periksa ulang jawaban AI (kontrak: id di luar menu_tersedia dibuang, maks 5 dipakai) */
const saringSaranAi = (jawaban, tersedia, idMenuDiKeranjang) => {
  if (!Array.isArray(jawaban?.rekomendasi)) throw new Error('jawaban layanan AI tidak sesuai kontrak');
  const perId = new Map(tersedia.map((m) => [m.menu_item_id, m]));
  const hasil = [];
  const sudah = new Set(idMenuDiKeranjang);
  for (const r of jawaban.rekomendasi) {
    const menu = perId.get(r?.menu_item_id);
    const varian = menu?.varian.find((v) => v.id === r?.menu_variant_id);
    if (!menu || !varian || sudah.has(menu.menu_item_id)) continue;
    sudah.add(menu.menu_item_id);
    const alasan = typeof r.alasan === 'string' && r.alasan.trim() ? r.alasan.trim().slice(0, MAKS_PANJANG_ALASAN) : 'Cocok dengan pesananmu';
    hasil.push(bentukSaran(menu, varian, alasan));
    if (hasil.length === MAKS_SARAN) break;
  }
  return hasil;
};

const tanyaAi = async (masukan) => {
  const res = await fetch(`${env.aiServiceUrl}/ai/recommend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': env.aiServiceApiKey },
    body: JSON.stringify(masukan),
    signal: AbortSignal.timeout(BATAS_WAKTU_AI_MS),
  });
  if (!res.ok) throw new Error(`layanan AI menjawab ${res.status}`);
  return res.json();
};

/**
 * data = { jumlah_orang?, keranjang?: [id varian], preferensi?, budget_per_orang? } (sudah divalidasi route).
 * Mengembalikan { sumber: 'ai' | 'cadangan', items }. Tidak pernah melempar error karena AI.
 */
export const rekomendasiMenu = async ({ jumlah_orang: jumlahOrang = 2, keranjang = [], preferensi = [], budget_per_orang: budget }) => {
  const tersedia = await bacaMenuTersedia();

  // Id varian di keranjang -> menunya. Varian yang tidak dikenal/sedang habis tetap dihitung "sudah dipilih"
  const varianKeranjang = keranjang.length
    ? await db('menu_variants').whereIn('id', keranjang).select('id', 'menu_item_id')
    : [];
  const idMenuDiKeranjang = new Set(varianKeranjang.map((v) => v.menu_item_id));

  if (Date.now() - waktuGagalTerakhir >= JEDA_SETELAH_GAGAL_MS) {
    try {
      const jawaban = await tanyaAi({
        jumlah_orang: jumlahOrang,
        keranjang: varianKeranjang.map((v) => ({ menu_item_id: v.menu_item_id, menu_variant_id: v.id, jumlah: 1 })),
        preferensi,
        budget_per_orang: budget ?? null,
        waktu: new Date().toISOString(),
        menu_tersedia: tersedia.map(({ andalan: _andalan, ...m }) => m),
      });
      const items = saringSaranAi(jawaban, tersedia, idMenuDiKeranjang);
      if (items.length > 0) return { sumber: 'ai', items };
    } catch (err) {
      waktuGagalTerakhir = Date.now();
      if (!env.isTest) console.warn(`[rekomendasi] pakai cadangan: ${err.message}`);
    }
  }

  return { sumber: 'cadangan', items: saranCadangan(tersedia, idMenuDiKeranjang) };
};

/** Khusus tes: hapus catatan gagal */
export const resetRekomendasi = () => {
  waktuGagalTerakhir = 0;
};
