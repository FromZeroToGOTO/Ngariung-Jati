/**
 * Seed 04: 53 menu Warung Pengkolan Jati Cabang 2 beserta varian dan harganya.
 *
 * Sumber: foto menu cetak (halaman makanan + halaman minuman) dan konfirmasi tim 22 Nov:
 *   - Bakakak Ayam Kampung: Sedang Rp120.000, Besar Rp125.000
 *   - Nila Bakar/Cobek/Goreng: Sedang (±300 gr) Rp50.000, Besar (±750 gr) Rp85.000
 *   - Lemon Tea: Es/Panas Rp15.000
 *   - Menu lain satu harga -> satu varian "Reguler"
 *
 * `deskripsi`, `tag`, dan `kelas_masak` masih PERKIRAAN SEMENTARA (disepakati 22 Nov),
 * nanti diperbaiki dengan menu.csv dari Devario.
 * kelas_masak: gorengan, sambel, minuman = cepat (docs/skema-database.md bagian 5).
 */

/** Menu satu harga: varian tunggal "Reguler" */
const reguler = (harga) => [{ nama: 'Reguler', harga }];
const UKURAN_NILA = [
  { nama: 'Sedang', harga: 50000 },
  { nama: 'Besar', harga: 85000 },
];
const KET_UKURAN_NILA = 'Ukuran Sedang ±300 gr, Besar ±750 gr.';

export const MENU = [
  // ===== Makanan (25) =====
  { nama: 'Nasi', kategori: 'makanan', kelas_masak: 'cepat', tag: ['nasi'], deskripsi: 'Nasi putih hangat.', varian: reguler(7000) },
  { nama: 'Nasi Tutug Oncom', kategori: 'makanan', kelas_masak: 'cepat', tag: ['nasi', 'oncom', 'khas_sunda'], deskripsi: 'Nasi yang diaduk dengan oncom, khas Sunda.', varian: reguler(12000) },
  {
    nama: 'Bakakak Ayam Kampung', kategori: 'makanan', kelas_masak: 'lama', andalan: true, tag: ['ayam', 'bakar', 'khas_sunda'],
    deskripsi: 'Ayam kampung utuh dibakar dengan bumbu khas Sunda. Menu andalan, cocok dimakan bersama.',
    varian: [
      { nama: 'Sedang', harga: 120000 },
      { nama: 'Besar', harga: 125000 },
    ],
  },
  { nama: 'Nila Bakar', kategori: 'makanan', kelas_masak: 'lama', tag: ['ikan', 'nila', 'bakar'], deskripsi: `Ikan nila dibakar. ${KET_UKURAN_NILA}`, varian: UKURAN_NILA },
  { nama: 'Nila Cobek', kategori: 'makanan', kelas_masak: 'normal', tag: ['ikan', 'nila', 'pedas', 'sambal'], deskripsi: `Ikan nila dengan sambal cobek. ${KET_UKURAN_NILA}`, varian: UKURAN_NILA },
  { nama: 'Nila Goreng', kategori: 'makanan', kelas_masak: 'normal', tag: ['ikan', 'nila', 'goreng'], deskripsi: `Ikan nila goreng. ${KET_UKURAN_NILA}`, varian: UKURAN_NILA },
  { nama: 'Ayam Goreng Bawang', kategori: 'makanan', kelas_masak: 'normal', tag: ['ayam', 'goreng'], deskripsi: 'Ayam goreng dengan taburan bawang.', varian: reguler(25000) },
  { nama: 'Garang Asem', kategori: 'makanan', kelas_masak: 'normal', tag: ['ayam', 'berkuah', 'asam'], deskripsi: 'Masakan berkuah dengan rasa asam segar.', varian: reguler(32500) },
  { nama: 'Sate Sapi', kategori: 'makanan', kelas_masak: 'normal', satuan: 'per 10 tusuk', tag: ['sapi', 'bakar'], deskripsi: 'Sate daging sapi, satu porsi 10 tusuk.', varian: reguler(55000) },
  { nama: 'Goreng Belut', kategori: 'makanan', kelas_masak: 'normal', tag: ['belut', 'goreng'], deskripsi: 'Belut goreng renyah.', varian: reguler(20000) },
  { nama: 'Cobek Belut', kategori: 'makanan', kelas_masak: 'normal', tag: ['belut', 'pedas', 'sambal'], deskripsi: 'Belut dengan sambal cobek.', varian: reguler(25000) },
  { nama: 'Oseng Ati Ampela', kategori: 'makanan', kelas_masak: 'normal', tag: ['ayam', 'ati_ampela', 'tumis'], deskripsi: 'Tumis ati dan ampela ayam.', varian: reguler(20000) },
  { nama: 'Tumis Kangkung', kategori: 'makanan', kelas_masak: 'normal', tag: ['sayur', 'tumis'], deskripsi: 'Kangkung tumis.', varian: reguler(17500) },
  { nama: 'Tumis Genjer', kategori: 'makanan', kelas_masak: 'normal', tag: ['sayur', 'tumis', 'khas_sunda'], deskripsi: 'Genjer tumis, sayuran khas Sunda.', varian: reguler(17500) },
  { nama: 'Tumis Peda', kategori: 'makanan', kelas_masak: 'normal', tag: ['ikan', 'asin', 'tumis'], deskripsi: 'Ikan peda (ikan asin) tumis.', varian: reguler(20000) },
  { nama: 'Tumis Jengkol', kategori: 'makanan', kelas_masak: 'normal', tag: ['jengkol', 'tumis'], deskripsi: 'Jengkol tumis.', varian: reguler(20000) },
  { nama: 'Goreng Asin Peda', kategori: 'makanan', kelas_masak: 'normal', tag: ['ikan', 'asin', 'goreng'], deskripsi: 'Ikan asin peda goreng.', varian: reguler(12500) },
  { nama: 'Goreng Jengkol', kategori: 'makanan', kelas_masak: 'normal', tag: ['jengkol', 'goreng'], deskripsi: 'Jengkol goreng.', varian: reguler(12500) },
  { nama: 'Mendoan', kategori: 'makanan', kelas_masak: 'cepat', satuan: 'per porsi isi 4', tag: ['tempe', 'goreng'], deskripsi: 'Tempe mendoan, satu porsi isi 4.', varian: reguler(12000) },
  { nama: 'Tempe Goreng', kategori: 'makanan', kelas_masak: 'cepat', satuan: 'per porsi isi 4', tag: ['tempe', 'goreng'], deskripsi: 'Tempe goreng, satu porsi isi 4.', varian: reguler(10000) },
  { nama: 'Tahu Goreng', kategori: 'makanan', kelas_masak: 'cepat', satuan: 'per porsi isi 4', tag: ['tahu', 'goreng'], deskripsi: 'Tahu goreng, satu porsi isi 4.', varian: reguler(10000) },
  { nama: 'Cimplung', kategori: 'makanan', kelas_masak: 'cepat', satuan: 'per porsi isi 4', tag: ['khas_sunda'], deskripsi: 'Cimplung khas Sunda, satu porsi isi 4.', varian: reguler(15000) },
  { nama: 'Karedok', kategori: 'makanan', kelas_masak: 'cepat', tag: ['sayur', 'kacang', 'khas_sunda'], deskripsi: 'Sayuran segar dengan bumbu kacang, khas Sunda.', varian: reguler(20000) },
  { nama: 'Pencok Kacang', kategori: 'makanan', kelas_masak: 'cepat', tag: ['sayur', 'kacang', 'khas_sunda'], deskripsi: 'Pencok kacang panjang khas Sunda.', varian: reguler(17500) },
  { nama: 'Pencok Leunca', kategori: 'makanan', kelas_masak: 'cepat', tag: ['sayur', 'khas_sunda'], deskripsi: 'Pencok leunca khas Sunda.', varian: reguler(17500) },

  // ===== Sambel (3) =====
  { nama: 'Sambel Terasi', kategori: 'sambel', kelas_masak: 'cepat', tag: ['sambal', 'pedas'], deskripsi: 'Sambal terasi.', varian: reguler(6000) },
  { nama: 'Sambel Tomat', kategori: 'sambel', kelas_masak: 'cepat', tag: ['sambal', 'pedas'], deskripsi: 'Sambal tomat.', varian: reguler(6000) },
  { nama: 'Sambel Surawung', kategori: 'sambel', kelas_masak: 'cepat', tag: ['sambal', 'pedas', 'khas_sunda'], deskripsi: 'Sambal dengan surawung (kemangi).', varian: reguler(6000) },

  // ===== Cemilan (2) =====
  { nama: 'Bubur Candil Campur', kategori: 'cemilan', kelas_masak: 'cepat', tag: ['manis'], deskripsi: 'Bubur candil campur yang manis.', varian: reguler(22500) },
  { nama: 'Tahu Gejrot', kategori: 'cemilan', kelas_masak: 'cepat', tag: ['tahu', 'pedas'], deskripsi: 'Tahu gejrot dengan kuah bumbu pedas manis.', varian: reguler(17500) },

  // ===== Aneka Gorengan (4), per 4 pcs =====
  { nama: 'Bala-bala', kategori: 'aneka_gorengan', kelas_masak: 'cepat', satuan: 'per 4 pcs', tag: ['sayur', 'goreng'], deskripsi: 'Bakwan sayur, isi 4.', varian: reguler(12000) },
  { nama: 'Cireng', kategori: 'aneka_gorengan', kelas_masak: 'cepat', satuan: 'per 4 pcs', tag: ['aci', 'goreng'], deskripsi: 'Aci goreng, isi 4.', varian: reguler(12000) },
  { nama: 'Gehu', kategori: 'aneka_gorengan', kelas_masak: 'cepat', satuan: 'per 4 pcs', tag: ['tahu', 'goreng'], deskripsi: 'Tahu isi tauge goreng, isi 4.', varian: reguler(12000) },
  { nama: 'Pisang Goreng', kategori: 'aneka_gorengan', kelas_masak: 'cepat', satuan: 'per 4 pcs', tag: ['pisang', 'manis', 'goreng'], deskripsi: 'Pisang goreng, isi 4.', varian: reguler(12000) },

  // ===== Minuman (19) =====
  { nama: 'Air Mineral', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman'], deskripsi: 'Air mineral.', varian: reguler(5000) },
  { nama: 'Es Teh Manis', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'teh', 'dingin', 'manis'], deskripsi: 'Teh manis dingin.', varian: reguler(6000) },
  { nama: 'Teh Manis Panas', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'teh', 'panas', 'manis'], deskripsi: 'Teh manis hangat.', varian: reguler(6000) },
  { nama: 'Es Teh Tawar', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'teh', 'dingin'], deskripsi: 'Teh tawar dingin.', varian: reguler(3000) },
  { nama: 'Es Jeruk', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'jeruk', 'dingin'], deskripsi: 'Es jeruk segar.', varian: reguler(15000) },
  { nama: 'Es Jeruk Murni', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'jeruk', 'dingin'], deskripsi: 'Es jeruk murni.', varian: reguler(25000) },
  { nama: 'Jeruk Panas', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'jeruk', 'panas'], deskripsi: 'Jeruk hangat.', varian: reguler(12500) },
  { nama: 'Es Teh Tarik', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'teh', 'dingin', 'manis'], deskripsi: 'Teh tarik dingin.', varian: reguler(18000) },
  { nama: 'Es Cingcau Hitam', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'dingin', 'manis'], deskripsi: 'Es cincau hitam.', varian: reguler(18000) },
  { nama: 'Es Cendol', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'dingin', 'manis'], deskripsi: 'Es cendol.', varian: reguler(20000) },
  { nama: 'Kopi Hitam', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'kopi', 'panas'], deskripsi: 'Kopi hitam.', varian: reguler(7500) },
  { nama: 'Es Kopi Susu', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'kopi', 'dingin', 'manis'], deskripsi: 'Kopi susu dingin.', varian: reguler(17500) },
  { nama: 'Kopi Susu Panas', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'kopi', 'panas', 'manis'], deskripsi: 'Kopi susu hangat (di menu cetak: Kopi Susu Hot).', varian: reguler(12500) },
  { nama: 'Kelapa Murni', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'kelapa', 'dingin'], deskripsi: 'Air kelapa murni.', varian: reguler(15000) },
  { nama: 'Jus Alpukat', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'jus', 'buah', 'dingin'], deskripsi: 'Jus alpukat.', varian: reguler(20000) },
  { nama: 'Jus Strawberry', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'jus', 'buah', 'dingin'], deskripsi: 'Jus stroberi.', varian: reguler(20000) },
  { nama: 'Jus Mangga', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'jus', 'buah', 'dingin'], deskripsi: 'Jus mangga.', varian: reguler(20000) },
  { nama: 'Jus Melon', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'jus', 'buah', 'dingin'], deskripsi: 'Jus melon.', varian: reguler(20000) },
  {
    nama: 'Lemon Tea', kategori: 'minuman', kelas_masak: 'cepat', tag: ['minuman', 'teh', 'lemon'], deskripsi: 'Teh lemon, tersedia dingin atau hangat.',
    varian: [
      { nama: 'Es', harga: 15000 },
      { nama: 'Panas', harga: 15000 },
    ],
  },
];

export const JUMLAH_MENU = 53;

/** Gagal dengan pesan jelas kalau jumlah menu berubah. Juga dipanggil 00_kosongkan.js SEBELUM menghapus data */
export const cekDataMenu = () => {
  if (MENU.length !== JUMLAH_MENU) {
    throw new Error(`Data menu berisi ${MENU.length} item, seharusnya ${JUMLAH_MENU}. Periksa daftar MENU.`);
  }
};

export async function seed(knex) {
  cekDataMenu();

  // id tidak bisa diisi manual (GENERATED ALWAYS), jadi ambil id hasil insert lalu cocokkan lewat nama (unik)
  const menuTersimpan = await knex('menu_items')
    .insert(MENU.map(({ varian, ...menu }) => ({ andalan: false, ...menu })))
    .returning(['id', 'nama']);
  const idMenu = new Map(menuTersimpan.map(({ id, nama }) => [nama, id]));

  await knex('menu_variants').insert(
    MENU.flatMap((menu) => menu.varian.map((v) => ({ menu_item_id: idMenu.get(menu.nama), ...v }))),
  );
}
