// DATA CONTOH untuk dashboard penerima tamu, sampai endpoint backend dibuat.
// Bentuknya sengaja sama dengan docs/kontrak-api.md supaya nanti tinggal diganti panggilan API:
//   CONTOH_ANTREAN    → GET /queue                           (bagian C)
//   CONTOH_MEJA       → GET /tables  (hanya "ringkasan")     (bagian B)
//   CONTOH_SARAN_MEJA → GET /tables/suggest?jumlah_orang=N   (bagian B)
// Nama dan angka mengikuti mockup Figma "Penerima tamu · Dashboard antrean".

const menitLalu = (menit) =>
  new Date(Date.now() - menit * 60 * 1000).toISOString();

const grupMenunggu = [
  ["A036", "Dimas", 2, 44],
  ["A037", "Kel. Hendra", 9, 43],
  ["A038", "Sinta", 4, 41],
  ["A039", "Budi", 5, 39],
  ["A040", "Wulan", 3, 37],
  ["A041", "Yusuf", 4, 35],
  ["A042", "Lestari", 2, 33],
];

export const CONTOH_ANTREAN = {
  items: [
    {
      id: 35,
      nomor: "A035",
      nama: "Rina",
      jumlah_orang: 4,
      sumber: "walk_in",
      status: "dipanggil",
      posisi: null,
      waktu_daftar: menitLalu(48),
      waktu_dipanggil: menitLalu(2),
      sisa_detik_toleransi: 192, // 3:12
    },
    ...grupMenunggu.map(([nomor, nama, jumlah_orang, menunggu_menit], i) => ({
      id: 36 + i,
      nomor,
      nama,
      jumlah_orang,
      sumber: "walk_in",
      status: "menunggu",
      posisi: i + 1,
      waktu_daftar: menitLalu(menunggu_menit),
      menunggu_menit,
    })),
  ],
  // Mockup: 38 grup menunggu, 152 orang
  ringkasan: {
    menunggu: 38,
    dipanggil: 1,
    hadir_sebagian: 0,
    total_orang_menunggu: 152,
  },
};

export const CONTOH_MEJA = {
  ringkasan: { total: 27, kosong: 1, terisi: 23, perlu_dibersihkan: 3 },
};

// Sesuai seed: indoor M01–M18 (4 kursi), saung S01–S03 (4) dan S04–S09 (6). Lebih dari 6 orang → gabung meja.
export function contohSaranMeja(jumlahOrang) {
  if (jumlahOrang <= 4) {
    return {
      tipe: "satu_meja",
      meja: [{ id: 7, nomor: "M07", kapasitas: 4, area: "indoor" }],
    };
  }
  if (jumlahOrang <= 6) {
    return {
      tipe: "satu_meja",
      meja: [{ id: 22, nomor: "S04", kapasitas: 6, area: "saung" }],
    };
  }
  return {
    tipe: "gabung_meja",
    meja: [
      { id: 23, nomor: "S05", kapasitas: 6, area: "saung" },
      { id: 24, nomor: "S06", kapasitas: 6, area: "saung" },
    ],
    total_kursi: 12,
  };
}
