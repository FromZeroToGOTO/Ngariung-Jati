// Teks dan hitungan meja yang dipakai halaman meja dan jendela meja

export const LABEL_STATUS_MEJA = { kosong: "Kosong", terisi: "Terisi", perlu_dibersihkan: "Perlu dibersihkan" };

export const LABEL_TAGIHAN = { belum_ada: "Belum ada tagihan", belum_lunas: "Belum lunas", lunas: "Lunas" };

/** Lama duduk dalam menit, dari waktu duduk (ISO) sampai `sekarang` (milidetik) */
export const durasiMenit = (waktuDuduk, sekarang) =>
  Math.max(0, Math.floor((sekarang - new Date(waktuDuduk).getTime()) / 60_000));
