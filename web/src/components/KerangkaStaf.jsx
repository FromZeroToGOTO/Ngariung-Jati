import { NavLink } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useJudulHalaman } from "../lib/judulHalaman";
import { NAMA_PERAN } from "../lib/peran";
import "./KerangkaStaf.css";

// Tab per peran, hanya ke halaman yang sudah ada. Peran lain belum punya lebih dari satu halaman
const TAB_PERAN = {
  penerima_tamu: [
    { ke: "/penerima-tamu", label: "Antrean" },
    { ke: "/penerima-tamu/meja", label: "Meja" },
    { ke: "/penerima-tamu/booking", label: "Booking" },
  ],
  // Halaman pesanan / Kitchen Display masih dibuat (milik Juanda); ketersediaan menu sudah bisa dipakai
  waiters: [
    { ke: "/waiters", label: "Pesanan" },
    { ke: "/waiters/menu", label: "Ketersediaan menu" },
  ],
  dapur: [
    { ke: "/dapur", label: "Kitchen Display" },
    { ke: "/dapur/menu", label: "Ketersediaan menu" },
  ],
};

// Kerangka semua halaman staf: bar atas (nama aplikasi, judul, staf yang login, tombol Keluar), tab, isi
export default function KerangkaStaf({ judul, children }) {
  const { user, logout } = useAuth();
  useJudulHalaman(judul);
  const tab = TAB_PERAN[user?.peran];

  return (
    <div className="kerangka">
      <header className="kerangka__bar">
        <div className="kerangka__bar-isi">
          <div>
            <p className="kerangka__merek merek">Sumping.ai</p>
            <h1 className="kerangka__judul">{judul}</h1>
          </div>
          <div className="kerangka__akun">
            <span className="kerangka__nama">
              {user?.nama}
              <small>{NAMA_PERAN[user?.peran] ?? user?.peran}</small>
            </span>
            <button type="button" className="kerangka__keluar" onClick={logout}>
              Keluar
            </button>
          </div>
        </div>
        {tab && (
          <nav className="kerangka__tab" aria-label="Halaman">
            {tab.map((t) => (
              <NavLink key={t.ke} to={t.ke} end className="kerangka__tab-item">
                {t.label}
              </NavLink>
            ))}
          </nav>
        )}
      </header>
      <main className="kerangka__isi">{children}</main>
    </div>
  );
}
