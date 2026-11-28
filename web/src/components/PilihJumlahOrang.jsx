import Ikon from "./Ikon";

const PILIHAN = [1, 2, 3, 4, 5];

/**
 * Jumlah orang: ketuk sekali untuk 1–5 orang, "6+" membuka pengatur untuk rombongan besar.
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
          <output aria-live="polite">{nilai} orang</output>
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
