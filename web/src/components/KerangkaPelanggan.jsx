import { useJudulHalaman } from "../lib/judulHalaman";
import "./KerangkaPelanggan.css";

// Kerangka halaman pelanggan (tanpa login): kepala cokelat muda dengan nama restoran + isi selebar HP.
// judulTab: judul tab browser kalau berbeda dari judul halaman (misalnya memuat nomor antrean)
export default function KerangkaPelanggan({ judul, judulTab, children }) {
  useJudulHalaman(judulTab ?? judul);
  return (
    <div className="pelanggan">
      <header className="pelanggan__kepala">
        <p className="pelanggan__label">Warung Pengkolan Jati, Cabang 2</p>
        <p className="pelanggan__merek merek">Sumping.ai</p>
        {judul && <h1 className="pelanggan__judul">{judul}</h1>}
      </header>
      <main className="pelanggan__isi">{children}</main>
    </div>
  );
}
