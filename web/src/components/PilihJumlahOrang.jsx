import Ikon from "./Ikon";
import InputAngka from "./InputAngka";

const PILIHAN = [1, 2, 3, 4, 5];

/**
 * Jumlah orang: ketuk sekali untuk 1–5 orang, "6+" membuka pengatur untuk rombongan besar: angkanya bisa diketik
 * langsung atau diubah dengan tombol - / +.
 * idLabel menghubungkan grup ini dengan label di atasnya (aria-labelledby).
 */
export default function PilihJumlahOrang({ nilai, onUbah, maks, disabled = false, idLabel, idError }) {
  const besar = nilai >= 6;

  return (
    <div className="jumlah-orang">
      <div className="pilihan" role="group" aria-labelledby={idLabel} aria-describedby={idError}>
        {PILIHAN.map((n) => (
          <button key={n} type="button" aria-pressed={nilai === n} onClick={() => onUbah(n)} disabled={disabled}>
            {n}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={besar}
          onClick={() => !besar && onUbah(6)}
          disabled={disabled}
          aria-label="6 orang atau lebih"
        >
          6+
        </button>
      </div>

      {besar && (
        <div className="stepper jumlah-orang__besar muncul">
          <button
            type="button"
            className="tombol tombol--garis"
            onClick={() => onUbah(nilai - 1)}
            disabled={disabled || nilai <= 6}
            aria-label="Kurangi satu orang"
          >
            <Ikon nama="kurang" />
          </button>
          <span className="stepper__isi">
            <InputAngka nilai={nilai} min={6} maks={maks} onUbah={onUbah} disabled={disabled} label="Jumlah orang, ketik angkanya" />
            <span aria-hidden="true">orang</span>
          </span>
          <button
            type="button"
            className="tombol tombol--garis"
            onClick={() => onUbah(nilai + 1)}
            disabled={disabled || nilai >= maks}
            aria-label="Tambah satu orang"
          >
            <Ikon nama="tambah" />
          </button>
        </div>
      )}
    </div>
  );
}
