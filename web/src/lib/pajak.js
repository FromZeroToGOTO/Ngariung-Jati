import { useEffect, useState } from "react";
import { api } from "./api";

// Tarif pajak tagihan (persen) dari GET /public/info, dibaca sekali per muat halaman.
// Hanya untuk tampilan (catatan di menu, pratinjau pembagian); angka tagihan selalu dihitung backend.

let janji = null;

const ambilPajakPersen = () => {
  if (!janji) {
    janji = api
      .get("/public/info")
      .then(({ data }) => Number(data.data.pajak_persen ?? 0))
      .catch(() => {
        janji = null; // coba lagi di pemakaian berikutnya
        return null;
      });
  }
  return janji;
};

/** Tarif pajak (angka), atau null selama dimuat / gagal dimuat */
export function usePajakPersen() {
  const [persen, setPersen] = useState(null);
  useEffect(() => {
    let aktif = true;
    void ambilPajakPersen().then((p) => {
      if (aktif) setPersen(p);
    });
    return () => {
      aktif = false;
    };
  }, []);
  return persen;
}

/** Sama dengan backend: dibulatkan ke rupiah terdekat */
export const hitungPajak = (subtotal, persen) => Math.round((subtotal * (persen ?? 0)) / 100);
