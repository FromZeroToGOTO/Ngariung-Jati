import "./KerangkaPelanggan.css";

// Kerangka halaman pelanggan (tanpa login): kepala cokelat dengan nama restoran + isi selebar HP
export default function KerangkaPelanggan({ judul, children }) {
  return (
    <div className="pelanggan">
      <header className="pelanggan__kepala">
        <p className="pelanggan__label">Warung Pengkolan Jati · Cabang 2</p>
        <p className="pelanggan__merek merek">Ngariung Jati</p>
        {judul && <h1 className="pelanggan__judul">{judul}</h1>}
      </header>
      <main className="pelanggan__isi">{children}</main>
    </div>
  );
}
