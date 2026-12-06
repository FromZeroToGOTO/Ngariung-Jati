import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import AsistenChat from "./AsistenChat";
import Ikon from "./Ikon";
import LogoSumping from "./LogoSumping";
import "./KerangkaPelanggan.css";

/**
 * Kerangka halaman pelanggan (tanpa login) dengan kepala foto gaya Sumping.ai, senada dengan halaman login.
 * HP: pita foto ringkas (logo, label, judul) supaya formulir atau tiket tetap terlihat di layar pertama.
 * Laptop (>= 1024px): panel foto di kiri yang tetap saat di-scroll, dengan alamat di bawah; isi di kanan.
 * `label` = konteks kecil di atas judul (mis. "Waiting list"), `foto` dari data/foto.js,
 * `samping` hanya tampil di panel laptop, `tengah` memusatkan isi secara vertikal (halaman pendek).
 * `asisten` menampilkan tombol "Tanya asisten" (bawaan aktif); `konteksAsisten` = { queue_token?, session_token? }.
 * `kembali` = alamat cadangan tombol "Kembali" (mis. "/"). Datang dari halaman lain di aplikasi -> kembali ke halaman
 * itu (sama dengan tombol back HP); dibuka langsung (scan QR, link) -> ke alamat cadangan. Tanpa prop: tanpa tombol.
 * `kembaliRiwayat={false}` = selalu ke alamat `kembali`, tanpa melihat riwayat. Untuk halaman status yang dibuka
 * setelah mengisi formulir (riwayat sebelumnya = formulir itu, jadi "Kembali" tidak boleh membukanya lagi).
 */
export default function KerangkaPelanggan({
  label,
  judul,
  samping,
  tengah = false,
  foto,
  asisten = true,
  konteksAsisten,
  kembali,
  kembaliRiwayat = true,
  children,
}) {
  const navigate = useNavigate();
  const lokasi = useLocation();
  // key "default" = halaman pertama yang dibuka di tab ini, jadi tidak ada halaman aplikasi sebelumnya
  const dibukaLangsung = lokasi.key === "default";
  const keSebelumnya = () =>
    kembaliRiwayat && !dibukaLangsung ? navigate(-1) : navigate(kembali, { replace: dibukaLangsung });

  // Judul tab mengikuti halaman, mis. "Menu · Sumping.ai" (label lebih singkat dari judul besar)
  const judulTab = label ?? judul;
  useEffect(() => {
    const sebelumnya = document.title;
    if (typeof judulTab === "string" && judulTab) document.title = `${judulTab} · Sumping.ai`;
    return () => {
      document.title = sebelumnya;
    };
  }, [judulTab]);

  return (
    <div className={"pelanggan" + (tengah ? " pelanggan--tengah" : "") + (asisten ? " pelanggan--asisten" : "")}>
      <header className="pelanggan__panel">
        <div className="pelanggan__lekat">
          {foto && (
            <img
              className="pelanggan__foto"
              src={foto.src}
              srcSet={foto.srcSet}
              sizes="(min-width: 1024px) 42vw, 100vw"
              width={foto.lebar}
              height={foto.tinggi}
              alt={foto.alt}
              style={{ objectPosition: foto.posisi }}
              fetchPriority="high"
            />
          )}
          <div className="pelanggan__bayang" aria-hidden="true" />
          <div className="pelanggan__panel-isi">
            <div className="pelanggan__atas">
              {kembali && (
                <button type="button" className="pelanggan__kembali" onClick={keSebelumnya}>
                  <Ikon nama="kiri" ukuran={18} />
                  Kembali
                </button>
              )}
              <LogoSumping varian="terang" ukuran="sedang" />
            </div>
            <div className="pelanggan__salam">
              {label && <p className="pelanggan__label">{label}</p>}
              {judul && <h1 className="pelanggan__judul">{judul}</h1>}
              {samping && <div className="pelanggan__samping">{samping}</div>}
            </div>
            <p className="pelanggan__alamat">
              <Ikon nama="lokasi" ukuran={16} />
              Warung Pengkolan Jati 2 · Sawah Pojok, Cimalaka, Sumedang
            </p>
          </div>
        </div>
      </header>
      <main className="pelanggan__isi">
        <div className="pelanggan__kolom">{children}</div>
      </main>
      {asisten && <AsistenChat konteks={konteksAsisten} />}
    </div>
  );
}
