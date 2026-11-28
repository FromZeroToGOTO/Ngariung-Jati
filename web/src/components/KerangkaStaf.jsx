import { useAuth } from "../context/AuthContext";
import { NAMA_PERAN } from "../lib/peran";
import Ikon from "./Ikon";
import LogoSumping from "./LogoSumping";
import "./KerangkaStaf.css";

/**
 * Kerangka semua halaman staf: bar atas (merek, cabang, staf yang login, Keluar), lalu kepala halaman
 * (judul, keterangan, aksi) dan isi. Lebar isi mengikuti layar sampai 1280px.
 */
export default function KerangkaStaf({ judul, keterangan, aksi, children }) {
  const { user, logout } = useAuth();

  return (
    <div className="staf">
      <a className="lompat-isi" href="#isi">
        Lompat ke isi
      </a>
      <header className="staf__bar">
        <div className="staf__bar-isi">
          <p className="staf__merek">
            <LogoSumping varian="terang" ukuran="kecil" />
          </p>
          <span className="staf__cabang">Warung Pengkolan Jati 2</span>
          <div className="staf__kanan">
            {user && (
              <p className="staf__akun">
                <span>{user.nama}</span>
                <small>{NAMA_PERAN[user.peran] ?? user.peran}</small>
              </p>
            )}
            <button type="button" className="tombol staf__keluar" onClick={logout}>
              <Ikon nama="keluar" />
              Keluar
            </button>
          </div>
        </div>
      </header>

      <main id="isi" className="staf__isi" tabIndex={-1}>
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
