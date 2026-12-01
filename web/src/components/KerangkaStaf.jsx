import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { NAMA_PERAN, NAVIGASI_PER_PERAN } from "../lib/peran";
import { useStokPeringatan } from "../lib/useStokPeringatan";
import Ikon from "./Ikon";
import LogoSumping from "./LogoSumping";
import "./KerangkaStaf.css";

/**
 * Kerangka semua halaman staf: menu samping (merek, cabang, halaman sesuai peran dari lib/peran.js, staf yang
 * login, Keluar) lalu kepala halaman (judul, keterangan, aksi) dan isi. Lebar isi mengikuti layar sampai 1344px.
 * - Layar >= 900px: menu menempel di kiri dan bisa dikecilkan menjadi ikon saja (nama halaman muncul saat ikon
 *   ditunjuk atau difokus). Pilihan disimpan di perangkat ini; tanpa pilihan, layar < 1280px mulai dari menu kecil.
 * - HP dan tablet tegak: bar atas dengan tombol menu, lalu menu muncul sebagai laci di atas halaman.
 * Setiap halaman memasang kerangkanya sendiri, jadi laci otomatis tertutup begitu pindah halaman.
 */

const KUNCI_CIUT = "sumping.menu-ciut";
const LAYAR_LEBAR = "(min-width: 900px)";

function bacaCiut() {
  try {
    const simpanan = localStorage.getItem(KUNCI_CIUT);
    if (simpanan !== null) return simpanan === "1";
  } catch {
    // Penyimpanan diblokir (mis. mode privat): pakai bawaan
  }
  return window.matchMedia("(max-width: 1279px)").matches;
}

function simpanCiut(ciut) {
  try {
    localStorage.setItem(KUNCI_CIUT, ciut ? "1" : "0");
  } catch {
    // Tidak tersimpan: pilihan tetap berlaku sampai halaman ditutup
  }
}

/** "Demo Manager" -> "DM" */
const inisial = (nama = "") =>
  nama
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((kata) => kata[0]?.toUpperCase() ?? "")
    .join("");

export default function KerangkaStaf({ judul, keterangan, aksi, children }) {
  const { user, logout } = useAuth();
  const navigasi = NAVIGASI_PER_PERAN[user?.peran] ?? [];
  const [ciut, setCiut] = useState(bacaCiut);
  const [laciBuka, setLaciBuka] = useState(false);
  const refTombolMenu = useRef(null);
  const refTutupLaci = useRef(null);
  const refKembalikanFokus = useRef(false);
  const namaPeran = NAMA_PERAN[user?.peran];
  // Angka merah di menu "Stok" (kritis + habis) dan notifikasi stok untuk dapur dan manager
  const stokPeringatan = useStokPeringatan();

  // Judul tab mengikuti halaman dan peran, mis. "Pesanan · Waiters", supaya beberapa tab mudah dibedakan
  useEffect(() => {
    const sebelumnya = document.title;
    document.title = [judul, namaPeran].filter(Boolean).join(" · ");
    return () => {
      document.title = sebelumnya;
    };
  }, [judul, namaPeran]);

  // Halaman staf baru dibuka (dari menu yang menempel, atau sesudah login): mulai dari atas, tidak mewarisi
  // posisi scroll halaman sebelumnya
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  function ubahCiut() {
    setCiut(!ciut);
    simpanCiut(!ciut);
  }

  function tutupLaci() {
    refKembalikanFokus.current = true;
    setLaciBuka(false);
  }

  // Laci terbuka: fokus ke tombol tutup, Esc menutup, halaman di belakangnya tidak ikut ter-scroll.
  // Laci ditutup: fokus kembali ke tombol menu. Baru bisa setelah render, karena selama laci terbuka bar atas
  // masih inert dan tidak bisa menerima fokus
  useEffect(() => {
    if (!laciBuka) {
      if (refKembalikanFokus.current) {
        refKembalikanFokus.current = false;
        refTombolMenu.current?.focus();
      }
      return undefined;
    }
    refTutupLaci.current?.focus();
    const tekanTombol = (e) => {
      if (e.key !== "Escape") return;
      refKembalikanFokus.current = true;
      setLaciBuka(false);
    };
    const overflowLama = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", tekanTombol);
    return () => {
      document.body.style.overflow = overflowLama;
      document.removeEventListener("keydown", tekanTombol);
    };
  }, [laciBuka]);

  // Layar melebar saat laci terbuka (tablet diputar): laci ditutup supaya isi halaman tidak tetap terkunci
  useEffect(() => {
    const layar = window.matchMedia(LAYAR_LEBAR);
    const ubah = (e) => {
      if (e.matches) setLaciBuka(false);
    };
    layar.addEventListener("change", ubah);
    return () => layar.removeEventListener("change", ubah);
  }, []);

  return (
    <div className={"staf" + (ciut ? " staf--ciut" : "") + (laciBuka ? " staf--laci-buka" : "")}>
      <a className="lompat-isi" href="#isi">
        Lompat ke isi
      </a>

      {/* HP dan tablet tegak */}
      <header className="staf__bar" inert={laciBuka}>
        <button
          ref={refTombolMenu}
          type="button"
          className="staf__tombol-menu"
          onClick={() => setLaciBuka(true)}
          aria-expanded={laciBuka}
          aria-controls="menu-samping"
        >
          <Ikon nama="menu" ukuran={22} label="Buka menu" />
        </button>
        <LogoSumping varian="terang" ukuran="kecil" />
      </header>
      {laciBuka && <div className="staf__latar" onClick={tutupLaci} aria-hidden="true" />}

      <aside id="menu-samping" className="samping" aria-label="Menu samping">
        <div className="samping__kepala">
          <span className="samping__merek">
            <LogoSumping varian="terang" ukuran="kecil" />
          </span>
          <span className="samping__cabang">Warung Pengkolan Jati 2</span>
          <button ref={refTutupLaci} type="button" className="samping__tutup" onClick={tutupLaci}>
            <Ikon nama="silang" ukuran={20} label="Tutup menu" />
          </button>
        </div>

        {navigasi.length > 0 && (
          <nav className="samping__nav" aria-label="Menu staf">
            <ul>
              {navigasi.map(({ ke, label, ikon }) => (
                <li key={ke}>
                  {/* end hanya bila ada menu lain di bawah alamat ini: "/penerima-tamu" tidak ikut aktif di
                      "/penerima-tamu/meja", tetapi "/waiters" tetap aktif di "/waiters/pesan/:id" */}
                  <NavLink
                    to={ke}
                    end={navigasi.some((lain) => lain.ke.startsWith(`${ke}/`))}
                    className="samping__item"
                  >
                    <Ikon nama={ikon} ukuran={20} />
                    <span className="samping__label">{label}</span>
                    {ke === "/stok" && stokPeringatan > 0 && (
                      <span className="samping__lencana angka" aria-label={`${stokPeringatan} menu stoknya kritis atau habis`}>
                        {stokPeringatan}
                      </span>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        )}

        <div className="samping__kaki">
          {user && (
            <p className="samping__akun">
              <span className="samping__inisial" aria-hidden="true">
                {inisial(user.nama)}
              </span>
              <span className="samping__label samping__akun-teks">
                <span>{user.nama}</span>
                <small>{NAMA_PERAN[user.peran] ?? user.peran}</small>
              </span>
            </p>
          )}
          <button type="button" className="samping__item" onClick={logout}>
            <Ikon nama="keluar" ukuran={20} />
            <span className="samping__label">Keluar</span>
          </button>
          <button
            type="button"
            className="samping__item samping__ciutkan"
            onClick={ubahCiut}
            aria-expanded={!ciut}
            aria-controls="menu-samping"
          >
            <Ikon nama={ciut ? "panel-lebar" : "panel-ciut"} ukuran={20} />
            <span className="samping__label">{ciut ? "Lebarkan menu" : "Kecilkan menu"}</span>
          </button>
        </div>
      </aside>

      <main id="isi" className="staf__isi" tabIndex={-1} inert={laciBuka}>
        <div className="staf__kepala">
          <div>
            <h1 className="staf__judul">{judul}</h1>
            {keterangan && <div className="staf__keterangan">{keterangan}</div>}
          </div>
          {aksi && <div className="staf__aksi">{aksi}</div>}
        </div>
        {children}
      </main>
    </div>
  );
}
