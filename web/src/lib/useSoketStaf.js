import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { PESAN_SESI_BERAKHIR, buatSoketStaf } from "./socket";

/**
 * Sambungan real-time untuk halaman staf, sesuai aturan kontrak API ("Sambungan ditolak atau diputus"):
 * - tiket tidak sah -> sesi ditandai berakhir (RuteStaf membawa ke halaman login)
 * - server bermasalah -> coba sambung lagi setelah 3 detik (socket.io-client tidak mengulang sendiri)
 * - diputus server saat tersambung (tiket sambungan ini kedaluwarsa) -> periksa sesi lewat GET /auth/me DI LATAR:
 *   halaman tidak diganti layar tunggu (isian tetap ada). Sesi masih sah (mis. sudah login lagi di tab lain) ->
 *   sambung lagi dengan tiket terbaru; sesi berakhir -> 401 membawa ke halaman login (api.js + RuteStaf)
 *
 * `event` = { 'meja:berubah': fungsi, ... }. `saatTersambung` dipanggil setiap (kembali) tersambung,
 * karena kabar yang terlewat selama terputus tidak dikirim ulang (REST = sumber kebenaran).
 * Fungsi boleh berganti setiap render; yang dipakai selalu versi terbaru.
 * Mengembalikan true saat tersambung.
 */
export function useSoketStaf(event, saatTersambung) {
  const { tandaiSesiBerakhir, cekSesi } = useAuth();
  const [tersambung, setTersambung] = useState(false);
  const terbaru = useRef({ event, saatTersambung });

  useEffect(() => {
    terbaru.current = { event, saatTersambung };
  });

  const namaEvent = Object.keys(event).sort().join(",");

  useEffect(() => {
    const socket = buatSoketStaf();
    let jedaSambung;
    let dilepas = false;

    socket.on("connect", () => {
      setTersambung(true);
      terbaru.current.saatTersambung?.();
    });
    socket.on("disconnect", (alasan) => {
      setTersambung(false);
      // Diputus server tidak disambung ulang otomatis oleh socket.io-client
      if (alasan === "io server disconnect") {
        void cekSesi({ diLatar: true }).then((sah) => {
          if (sah && !dilepas) socket.connect();
        });
      }
    });
    socket.on("connect_error", (err) => {
      setTersambung(false);
      if (err.message === PESAN_SESI_BERAKHIR) tandaiSesiBerakhir();
      else jedaSambung = setTimeout(() => socket.connect(), 3000);
    });
    for (const nama of namaEvent.split(",").filter(Boolean)) {
      socket.on(nama, (isi) => terbaru.current.event[nama]?.(isi));
    }
    socket.connect();

    return () => {
      dilepas = true;
      socket.removeAllListeners();
      socket.disconnect();
      clearTimeout(jedaSambung);
    };
  }, [namaEvent, cekSesi, tandaiSesiBerakhir]);

  return tersambung;
}

/**
 * Ambil data pertama kali, lalu ulang tiap `intervalMs` sebagai cadangan kalau real-time putus.
 * Mengembalikan `muatSebentarLagi`: banyak kabar berdekatan (mis. 3 meja berubah sekaligus) cukup
 * diambil ulang sekali, 300 ms setelah kabar terakhir.
 */
export function useMuatOtomatis(muat, intervalMs = 30_000) {
  const jeda = useRef(null);

  useEffect(() => {
    const pertama = setTimeout(() => void muat(), 0);
    const pewaktu = setInterval(() => void muat(), intervalMs);
    return () => {
      clearTimeout(pertama);
      clearInterval(pewaktu);
      clearTimeout(jeda.current);
    };
  }, [muat, intervalMs]);

  return useCallback(() => {
    clearTimeout(jeda.current);
    jeda.current = setTimeout(() => void muat(), 300);
  }, [muat]);
}
