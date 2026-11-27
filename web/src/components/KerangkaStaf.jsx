import { useAuth } from "../context/AuthContext";
import { NAMA_PERAN } from "../lib/peran";
import "./KerangkaStaf.css";

// Kerangka semua halaman staf: bar atas (nama aplikasi, judul, staf yang login, tombol Keluar) + isi
export default function KerangkaStaf({ judul, children }) {
  const { user, logout } = useAuth();

  return (
    <div className="kerangka">
      <header className="kerangka__bar">
        <div className="kerangka__bar-isi">
          <div>
            <p className="kerangka__merek merek">Ngariung Jati</p>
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
      </header>
      <main className="kerangka__isi">{children}</main>
    </div>
  );
}
