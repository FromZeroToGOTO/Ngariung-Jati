import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Ikon from "./Ikon";

const BISA_FOKUS =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DURASI_KELUAR_MS = 140;

/**
 * Dialog dasar: lembar dari bawah di HP, modal di tengah pada layar >= 640px.
 * - Esc, klik latar, dan tombol tutup menutup dialog (dengan animasi keluar singkat).
 * - Fokus pindah ke isi dialog, Tab berputar di dalamnya, lalu kembali ke tombol pemicu.
 * - Scroll halaman di belakang dikunci selama dialog terbuka.
 * - `kaki` = tombol aksi yang selalu terlihat di bawah, walau isi dialog di-scroll.
 * - `kelas` = kelas tambahan untuk kotak dialog (misalnya tinggi tetap), `fokusAwal` = ref elemen yang
 *   difokuskan saat dibuka (bawaan: isian pertama).
 */
export default function Dialog({ judul, keterangan, onTutup, lebar, kaki, kelas, fokusAwal, children }) {
  const idJudul = useId();
  const idKet = useId();
  const kotak = useRef(null);
  const isi = useRef(null);
  const kakiRef = useRef(null);
  const tutupRef = useRef(onTutup);
  // Hanya dibaca sekali saat dibuka, jadi disimpan sebagai ref (bukan dependensi efek)
  const fokusAwalRef = useRef(fokusAwal);
  const [keluar, setKeluar] = useState(false);

  useEffect(() => {
    tutupRef.current = onTutup;
  }, [onTutup]);

  const tutup = useCallback(() => {
    if (keluar) return;
    const tanpaGerak = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (tanpaGerak) {
      tutupRef.current();
      return;
    }
    setKeluar(true);
    setTimeout(() => tutupRef.current(), DURASI_KELUAR_MS);
  }, [keluar]);

  const tutupTerkini = useRef(tutup);
  useEffect(() => {
    tutupTerkini.current = tutup;
  }, [tutup]);

  useEffect(() => {
    const pemicu = document.activeElement;
    const overflowLama = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // Fokus awal: isian pertama; kalau tidak ada (dialog konfirmasi), tombol pertama di kaki,
    // yaitu tombol aman "Batal", supaya Enter tidak langsung menjalankan aksi yang merusak
    const pertama =
      fokusAwalRef.current?.current ?? isi.current?.querySelector(BISA_FOKUS) ?? kakiRef.current?.querySelector(BISA_FOKUS);
    (pertama ?? kotak.current).focus({ preventScroll: true });

    const saatTombol = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        tutupTerkini.current();
        return;
      }
      if (e.key !== "Tab") return;
      const daftar = [...kotak.current.querySelectorAll(BISA_FOKUS)];
      if (daftar.length === 0) return;
      const awal = daftar[0];
      const akhir = daftar[daftar.length - 1];
      if (e.shiftKey && document.activeElement === awal) {
        e.preventDefault();
        akhir.focus();
      } else if (!e.shiftKey && document.activeElement === akhir) {
        e.preventDefault();
        awal.focus();
      }
    };
    document.addEventListener("keydown", saatTombol);

    return () => {
      document.removeEventListener("keydown", saatTombol);
      document.body.style.overflow = overflowLama;
      if (pemicu instanceof HTMLElement && pemicu.isConnected) pemicu.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className={"dialog-latar" + (keluar ? " dialog-latar--keluar" : "")}
      onMouseDown={(e) => e.target === e.currentTarget && tutup()}
    >
      <div
        ref={kotak}
        className={"dialog" + (kelas ? ` ${kelas}` : "")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idJudul}
        aria-describedby={keterangan ? idKet : undefined}
        tabIndex={-1}
        style={lebar ? { "--lebar-dialog": lebar } : undefined}
      >
        <div className="dialog__pegangan" aria-hidden="true" />
        <div className="dialog__kepala">
          <div>
            <h2 id={idJudul}>{judul}</h2>
            {keterangan && (
              <p id={idKet} className="teks-redup">
                {keterangan}
              </p>
            )}
          </div>
          <button type="button" className="tombol tombol--hantu tombol--ikon" onClick={tutup} aria-label="Tutup">
            <Ikon nama="silang" />
          </button>
        </div>
        <div ref={isi} className="dialog__isi">
          {children}
        </div>
        {kaki && (
          <div ref={kakiRef} className="dialog__kaki">
            {kaki}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
