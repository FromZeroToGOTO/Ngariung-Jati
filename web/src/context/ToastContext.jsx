import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import Ikon from "../components/Ikon";

const ToastContext = createContext(null);
const LAMA_TAMPIL_MS = 4000;
const IKON = { sukses: "centang", galat: "peringatan", info: "info" };

/**
 * Kabar singkat setelah aksi (mis. "A012 dipanggil"). Tidak mencuri fokus: diumumkan pembaca layar
 * lewat wilayah aria-live, hilang sendiri setelah 4 detik, dan bisa ditutup. Paling banyak 3 sekaligus.
 */
export function ToastProvider({ children }) {
  const [daftar, setDaftar] = useState([]);
  const nomor = useRef(0);

  const tutup = useCallback((id) => setDaftar((lama) => lama.filter((t) => t.id !== id)), []);

  const tampilkan = useCallback(
    (pesan, jenis = "sukses") => {
      const id = ++nomor.current;
      setDaftar((lama) => [...lama.slice(-2), { id, pesan, jenis }]);
      setTimeout(() => tutup(id), LAMA_TAMPIL_MS);
    },
    [tutup],
  );

  const nilai = useMemo(() => ({ tampilkan }), [tampilkan]);

  return (
    <ToastContext.Provider value={nilai}>
      {children}
      <div className="toast-wadah" role="status" aria-live="polite">
        {daftar.map((t) => (
          <div key={t.id} className={`toast toast--${t.jenis}`}>
            <Ikon nama={IKON[t.jenis]} />
            <span>{t.pesan}</span>
            <button
              type="button"
              className="tombol tombol--hantu tombol--ikon"
              onClick={() => tutup(t.id)}
              aria-label="Tutup kabar"
            >
              <Ikon nama="silang" ukuran={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast harus dipakai di dalam <ToastProvider>");
  return ctx;
}
