// Panduan porsi rombongan. Angkanya perkiraan PIC (docs/info-pic.md no. 5), bukan hasil pengukuran.
export const PORSI = {
  bakakak: { min: 3, maks: 4 },
  nila: { min: 2, maks: 3 },
};

const jarakKeTengah = (s, orang) => Math.abs((s.min + s.maks) / 2 - orang);

/** Semua jumlah bakakak + nila yang pas untuk `orang`: batas bawah dan atas porsinya mengapit jumlah orang */
function kandidat(orang) {
  const hasil = [];
  for (let bakakak = 0; bakakak * PORSI.bakakak.min <= orang; bakakak++) {
    for (let nila = 0; bakakak * PORSI.bakakak.min + nila * PORSI.nila.min <= orang; nila++) {
      const min = bakakak * PORSI.bakakak.min + nila * PORSI.nila.min;
      const maks = bakakak * PORSI.bakakak.maks + nila * PORSI.nila.maks;
      if (maks >= orang) hasil.push({ bakakak, nila, min, maks });
    }
  }
  return hasil;
}

/**
 * Saran lauk utama: campuran (paling seimbang), bakakak saja, lalu nila saja. Yang tidak pas dilewati, misalnya
 * 5 orang tidak bisa bakakak saja (1 ekor kurang, 2 ekor berlebih). Kosong untuk 1 orang.
 */
export function saranPorsi(orang) {
  const semua = kandidat(orang).sort(
    (a, b) =>
      Math.abs(a.bakakak - a.nila) - Math.abs(b.bakakak - b.nila) ||
      jarakKeTengah(a, orang) - jarakKeTengah(b, orang) ||
      b.bakakak - a.bakakak,
  );
  const satuJenis = [...semua].sort((a, b) => jarakKeTengah(a, orang) - jarakKeTengah(b, orang));
  return [
    semua.find((s) => s.bakakak > 0 && s.nila > 0),
    satuJenis.find((s) => s.nila === 0),
    satuJenis.find((s) => s.bakakak === 0),
  ].filter(Boolean);
}
