import { Component } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { GalatMuatHalaman } from "../lib/muatHalaman";
import { halamanAwal } from "../lib/peran";
import Ikon from "./Ikon";
import LogoSumping from "./LogoSumping";
import "./PenjagaGalat.css";

/**
 * Error Boundary semua halaman (temuan S6). Tanpa ini, galat saat menampilkan halaman, atau file halaman yang gagal
 * diunduh (lihat lib/muatHalaman.js), membuat seluruh layar putih tanpa jalan keluar.
 *
 * Menggantinya dengan layar "Muat ulang" + "Kembali". Pindah alamat mengosongkan galat, jadi halaman lain tetap bisa
 * dibuka tanpa memuat ulang. Galat di event handler dan kode async tidak sampai ke sini (perilaku React); itu
 * ditangani tiap halaman seperti biasa. React sudah mencatat galat yang tertangkap ke console.
 */
export default function PenjagaGalat({ children }) {
  const { pathname } = useLocation();
  return <BatasGalat kunciReset={pathname}>{children}</BatasGalat>;
}

class BatasGalat extends Component {
  state = { galat: null, kunci: this.props.kunciReset };

  static getDerivedStateFromError(galat) {
    return { galat };
  }

  // Pindah alamat mengosongkan galat. Alamat baru dicatat sebelum halamannya dirender, jadi galat dari halaman
  // baru itu sendiri tetap tampil dan tidak langsung dikosongkan lagi
  static getDerivedStateFromProps(props, state) {
    return props.kunciReset === state.kunci ? null : { galat: null, kunci: props.kunciReset };
  }

  render() {
    if (this.state.galat) return <LayarGalat galat={this.state.galat} />;
    return this.props.children;
  }
}

function LayarGalat({ galat }) {
  const lokasi = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const gagalMuat = galat instanceof GalatMuatHalaman;

  // "Kembali" bila halaman ini dibuka dari halaman lain di aplikasi; selain itu ke halaman awal sesuai peran
  const bisaKembali = lokasi.key !== "default";
  const tujuanAwal = user ? halamanAwal(user.peran) : "/";
  const bisaKeAwal = !bisaKembali && tujuanAwal !== lokasi.pathname;
  const detail = (gagalMuat ? galat.cause?.message : galat?.message) || String(galat);

  return (
    <main className="layar-galat">
      <div className="layar-galat__isi">
        <LogoSumping />
        <section className="kartu layar-galat__kartu" role="alert">
          <Ikon nama="peringatan" ukuran={28} className="layar-galat__ikon" />
          <h1 className="layar-galat__judul">{gagalMuat ? "Halaman gagal dimuat" : "Halaman tidak dapat ditampilkan"}</h1>
          <p className="layar-galat__teks">
            {gagalMuat
              ? "Koneksi internet mungkin terputus, atau aplikasi baru saja diperbarui. Periksa koneksi, lalu muat ulang."
              : "Terjadi kesalahan pada halaman ini. Muat ulang, atau kembali ke halaman sebelumnya."}
          </p>
          <div className="layar-galat__aksi">
            <button type="button" className="tombol tombol--utama tombol--besar" onClick={() => window.location.reload()}>
              <Ikon nama="ulang" />
              Muat ulang
            </button>
            {bisaKembali && (
              <button type="button" className="tombol tombol--garis tombol--besar" onClick={() => navigate(-1)}>
                Kembali
              </button>
            )}
            {bisaKeAwal && (
              <button
                type="button"
                className="tombol tombol--garis tombol--besar"
                onClick={() => navigate(tujuanAwal, { replace: true })}
              >
                Ke halaman awal
              </button>
            )}
          </div>
          <details className="layar-galat__detail">
            <summary>Detail untuk tim teknis</summary>
            <code>{detail}</code>
          </details>
        </section>
      </div>
    </main>
  );
}
