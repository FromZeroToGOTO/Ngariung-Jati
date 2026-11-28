import "./KerangkaPelanggan.css";

/**
 * Kerangka halaman bermerek (pelanggan tanpa login, juga halaman login staf).
 * HP: pita cokelat berisi nama restoran, kartu pertama sedikit menumpuk ke pita.
 * Laptop (>= 1024px): dua kolom, panel merek di kiri (tetap saat di-scroll), isi di kanan.
 * `foto` (lihat data/foto.js) mengisi pita/panel dengan foto warung yang memudar ke cokelat.
 * `samping` hanya tampil di panel kiri versi laptop. `tengah` memusatkan isi secara vertikal.
 */
export default function KerangkaPelanggan({ judul, samping, tengah = false, foto, children }) {
  const kelas = ["pelanggan", tengah && "pelanggan--tengah", foto && "pelanggan--foto"].filter(Boolean).join(" ");

  return (
    <div className={kelas}>
      <header className="pelanggan__panel">
        <div className="pelanggan__lekat">
          {foto && (
            <img
              className="pelanggan__foto"
              src={foto.src}
              alt={foto.alt}
              width={foto.lebar}
              height={foto.tinggi}
              style={{ objectPosition: foto.posisi, aspectRatio: `${foto.lebar} / ${foto.tinggi}` }}
              fetchPriority="high"
            />
          )}
          <div className="pelanggan__panel-isi">
            <p className="pelanggan__cabang">Warung Pengkolan Jati · Cabang 2</p>
            <p className="pelanggan__merek merek">Ngariung Jati</p>
            {judul && <h1 className="pelanggan__judul">{judul}</h1>}
            {samping && <div className="pelanggan__samping">{samping}</div>}
          </div>
        </div>
      </header>
      <main className="pelanggan__isi">
        <div className="pelanggan__kolom">{children}</div>
      </main>
    </div>
  );
}
