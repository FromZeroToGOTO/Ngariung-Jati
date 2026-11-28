import "./KerangkaPelanggan.css";

/**
 * Kerangka halaman bermerek (pelanggan tanpa login, juga halaman login staf).
 * HP: pita cokelat berisi nama restoran, kartu pertama sedikit menumpuk ke pita.
 * Laptop (>= 1024px): dua kolom, panel merek di kiri (tetap saat di-scroll), isi di kanan.
 * `samping` hanya tampil di panel kiri versi laptop. `tengah` memusatkan isi secara vertikal.
 */
export default function KerangkaPelanggan({ judul, samping, tengah = false, children }) {
  return (
    <div className={"pelanggan" + (tengah ? " pelanggan--tengah" : "")}>
      <header className="pelanggan__panel">
        <div className="pelanggan__panel-isi">
          <p className="pelanggan__cabang">Warung Pengkolan Jati · Cabang 2</p>
          <p className="pelanggan__merek merek">Ngariung Jati</p>
          {judul && <h1 className="pelanggan__judul">{judul}</h1>}
          {samping && <div className="pelanggan__samping">{samping}</div>}
        </div>
      </header>
      <main className="pelanggan__isi">
        <div className="pelanggan__kolom">{children}</div>
      </main>
    </div>
  );
}
