// Potongan tampilan yang dipakai semua dasbor staf (antrean, meja, dapur, kasir). Gayanya di index.css.

/** Kartu angka ringkasan, mis. "Meja kosong 12 dari 27 meja". `perhatian` memberi titik kuning di label */
export function AngkaKartu({ label, nilai, sub, perhatian = false }) {
  return (
    <div className="kartu angka-kartu">
      <p className={"angka-kartu__label" + (perhatian ? " angka-kartu__label--perhatian" : "")}>{label}</p>
      <p className="angka-kartu__nilai angka">{nilai ?? "–"}</p>
      <p className="angka-kartu__sub angka">{sub}</p>
    </div>
  );
}

/** Keadaan kosong dengan garis putus-putus */
export function Kosong({ judul, children }) {
  return (
    <div className="kosong">
      <p className="kosong__judul">{judul}</p>
      {children && <p className="teks-redup">{children}</p>}
    </div>
  );
}
