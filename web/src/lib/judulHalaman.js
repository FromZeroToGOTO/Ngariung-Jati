import { useEffect } from "react";

const NAMA_APLIKASI = "Sumping.ai";

// Judul tab browser per halaman, misalnya "Status antrean A012 · Sumping.ai"
export function useJudulHalaman(judul) {
  useEffect(() => {
    document.title = judul ? `${judul} · ${NAMA_APLIKASI}` : NAMA_APLIKASI;
  }, [judul]);
}
