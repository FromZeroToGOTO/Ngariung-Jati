import { lazy } from "react";

/**
 * Halaman dimuat saat dibuka (React.lazy), ditambah penanganan file halaman yang gagal diunduh (temuan S6).
 *
 * Penyebab umum: aplikasi baru di-deploy sementara tab lama masih terbuka (tablet staf jarang di-refresh). Tab itu
 * meminta file halaman versi lama (nama berkode acak) yang sudah tidak ada di server. Penyebab lain: koneksi HP
 * putus tepat saat pindah halaman. Tanpa penanganan, layar menjadi putih.
 *
 * Saat gagal, seluruh aplikasi dimuat ulang sekali secara otomatis (index.html terbaru menunjuk file versi baru).
 * Muat ulang otomatis paling sering sekali per 10 detik per tab supaya tidak berulang tanpa henti, dan tidak
 * dilakukan saat perangkat offline (browser hanya akan menampilkan halaman "tidak ada internet"). Selain itu,
 * galat diteruskan sebagai GalatMuatHalaman ke PenjagaGalat, yang menampilkan tombol "Muat ulang".
 */

const KUNCI_MUAT_ULANG = "sumping.muat-ulang-otomatis";
const JEDA_MUAT_ULANG_MS = 10_000;

/** File halaman gagal diunduh atau dijalankan. Penyebab aslinya ada di `cause` */
export class GalatMuatHalaman extends Error {
  constructor(penyebab) {
    super("File halaman gagal dimuat", { cause: penyebab });
    this.name = "GalatMuatHalaman";
  }
}

function bolehMuatUlangOtomatis() {
  if (navigator.onLine === false) return false;
  try {
    const terakhir = Number(sessionStorage.getItem(KUNCI_MUAT_ULANG));
    if (Date.now() - terakhir < JEDA_MUAT_ULANG_MS) return false;
    sessionStorage.setItem(KUNCI_MUAT_ULANG, String(Date.now()));
    return true;
  } catch {
    // Penyimpanan diblokir (mis. mode privat): tanpa penanda, muat ulang bisa berulang terus, jadi serahkan ke tombol
    return false;
  }
}

/** Pengganti `lazy(() => import("./pages/..."))` untuk halaman di App.jsx */
export function lazyHalaman(impor) {
  return lazy(() =>
    impor().catch((galat) => {
      if (bolehMuatUlangOtomatis()) {
        window.location.reload();
        // Layar "Memuat" tetap tampil sampai halaman benar-benar dimuat ulang
        return new Promise(() => {});
      }
      throw new GalatMuatHalaman(galat);
    }),
  );
}
