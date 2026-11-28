// Pembantu menu digital (GET /public/menu, GET /menu, event menu:ketersediaan)

/** Preferensi pelanggan (PRD FR-QR-02): tidak pedas, ayam, ikan, sayur, budget */
export const PREFERENSI = [
  { kunci: "tidak_pedas", label: "Tidak pedas", cocok: (m) => !m.tag.includes("pedas") },
  { kunci: "ayam", label: "Ayam", cocok: (m) => m.tag.includes("ayam") },
  { kunci: "ikan", label: "Ikan", cocok: (m) => m.tag.includes("ikan") },
  { kunci: "sayur", label: "Sayur", cocok: (m) => m.tag.includes("sayur") },
  { kunci: "hemat", label: "≤ Rp20.000", cocok: (m) => m.harga_mulai !== null && m.harga_mulai <= 20_000 },
];

/** Huruf kecil tanpa tanda baca, supaya "es teh" cocok dengan "Es Teh Manis" */
const normal = (teks) => (teks ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ");

/**
 * Saring daftar kategori di browser (53 menu, cukup cepat tanpa bolak-balik ke server).
 * `preferensi` = Set kunci PREFERENSI; semua yang dipilih harus cocok.
 * Kategori tanpa menu yang lolos dibuang.
 */
export function saringMenu(kategori, { kategoriDipilih = "semua", cari = "", preferensi = new Set(), hanyaHabis = false } = {}) {
  const kata = normal(cari).split(" ").filter(Boolean);
  const aturan = PREFERENSI.filter((p) => preferensi.has(p.kunci));
  return kategori
    .filter((k) => kategoriDipilih === "semua" || k.kategori === kategoriDipilih)
    .map((k) => ({
      ...k,
      items: k.items.filter((m) => {
        if (hanyaHabis && m.bisa_dipesan) return false;
        if (!aturan.every((p) => p.cocok(m))) return false;
        if (kata.length === 0) return true;
        const isi = normal(`${m.nama} ${m.deskripsi} ${m.tag.join(" ")}`);
        return kata.every((k2) => isi.includes(k2));
      }),
    }))
    .filter((k) => k.items.length > 0);
}

/**
 * Gabungkan isi event menu:ketersediaan ke data menu yang sedang tampil.
 * Isi event: { menu_item_id, tersedia, bisa_dipesan, varian: [{ id, tersedia, bisa_dipesan }] }
 */
export function terapkanKetersediaan(data, kabar) {
  if (!data) return data;
  const varianBaru = new Map(kabar.varian.map((v) => [v.id, v]));
  return {
    ...data,
    kategori: data.kategori.map((k) => ({
      ...k,
      items: k.items.map((m) =>
        m.id !== kabar.menu_item_id
          ? m
          : {
              ...m,
              tersedia: kabar.tersedia,
              bisa_dipesan: kabar.bisa_dipesan,
              varian: m.varian.map((v) => (varianBaru.has(v.id) ? { ...v, ...varianBaru.get(v.id) } : v)),
            },
      ),
    })),
  };
}

/**
 * Ubah ketersediaan satu menu (idVarian kosong) atau satu ukurannya di data yang sedang tampil, lalu hitung
 * ulang bisa_dipesan dengan aturan backend (menu dan varian sama-sama aktif dan tersedia).
 */
export function ubahKetersediaanLokal(data, idMenu, idVarian, tersedia) {
  if (!data) return data;
  const bisa = (menu, v) => menu.aktif !== false && menu.tersedia && v.aktif !== false && v.tersedia;
  return {
    ...data,
    kategori: data.kategori.map((k) => ({
      ...k,
      items: k.items.map((m) => {
        if (m.id !== idMenu) return m;
        const menu = idVarian ? m : { ...m, tersedia };
        const varian = m.varian.map((v) => {
          const baru = idVarian === v.id ? { ...v, tersedia } : v;
          return { ...baru, bisa_dipesan: bisa(menu, baru) };
        });
        return { ...menu, varian, bisa_dipesan: varian.some((v) => v.bisa_dipesan) };
      }),
    })),
  };
}

/** Jumlah menu di semua kategori */
export const hitungMenu = (kategori) => kategori.reduce((s, k) => s + k.items.length, 0);
