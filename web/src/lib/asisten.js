// Pembantu widget asisten AI (POST /public/assistant/chat, kontrak API kelompok J)

export const MAKS_PESAN = 500;
const MAKS_RIWAYAT = 10;
/** Batas isi satu pesan riwayat di backend; jawaban asisten yang lebih panjang dipotong saat dikirim ulang */
const MAKS_ISI_RIWAYAT = 2000;
/** Pesan yang disimpan di tab ini (hanya untuk ditampilkan lagi saat pindah halaman) */
const MAKS_DISIMPAN = 40;

/**
 * Riwayat untuk backend: maks 10 pesan terakhir yang berhasil, terlama di depan.
 * Pesan yang gagal terkirim tidak ikut, karena asisten belum pernah melihatnya.
 */
export function buatRiwayat(daftar) {
  return daftar
    .filter((p) => !p.gagal)
    .slice(-MAKS_RIWAYAT)
    .map(({ peran, isi }) => ({ peran, isi: isi.slice(0, MAKS_ISI_RIWAYAT) }));
}

/**
 * Link `tindakan` dari kontrak -> tujuan di aplikasi web ini.
 * Kontrak mengizinkan /menu, /antrean/daftar, /booking, dan WhatsApp outlet. Link lain tidak ditampilkan
 * (route tak dikenal dialihkan ke beranda), jadi tambahkan di sini bila kontrak menambah halaman.
 */
const HALAMAN_TERSEDIA = {
  "/antrean/daftar": "/antrean",
  "/booking": "/booking",
  "/menu": "/menu",
};

/** { tipe: 'halaman', ke } | { tipe: 'wa', href } | null (tidak ditampilkan) */
export function tujuanTindakan(link) {
  if (typeof link !== "string") return null;
  if (/^https:\/\/wa\.me\/\d+(\?.*)?$/.test(link)) return { tipe: "wa", href: link };
  const ke = HALAMAN_TERSEDIA[link];
  return ke ? { tipe: "halaman", ke } : null;
}

/** Id unik sederhana (crypto.randomUUID tidak tersedia di http biasa, mis. saat uji dari HP lewat Wi-Fi) */
export const buatId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// Percakapan disimpan di sessionStorage: tetap ada saat pindah halaman di tab yang sama, hilang saat tab
// ditutup. Tidak pernah dikirim ke server untuk disimpan (kontrak: obrolan tidak disimpan).
const KUNCI = "sumping_asisten";

export function ambilPercakapan() {
  try {
    const data = JSON.parse(sessionStorage.getItem(KUNCI) ?? "[]");
    return Array.isArray(data) ? data.filter((p) => p && typeof p.isi === "string" && p.peran) : [];
  } catch {
    return [];
  }
}

export function simpanPercakapan(daftar) {
  try {
    if (daftar.length === 0) sessionStorage.removeItem(KUNCI);
    else sessionStorage.setItem(KUNCI, JSON.stringify(daftar.slice(-MAKS_DISIMPAN)));
  } catch {
    /* storage tidak tersedia (mode privat) */
  }
}
