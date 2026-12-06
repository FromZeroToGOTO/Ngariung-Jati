// Keranjang pesanan pelanggan di meja (sebelum POST /public/tables/:qr_token/orders).
// Disimpan di sessionStorage per kunjungan: tetap ada saat halaman dimuat ulang, hilang saat tab ditutup.
// Satu baris = satu ukuran menu + catatan. Ukuran sama dengan catatan sama digabung.

// Revisi tim 7 Des: rombongan besar boleh memesan semua menu sekaligus, porsi sebanyak yang dibutuhkan
export const MAKS_BARIS = 200; // kontrak: items 1-200
export const MAKS_JUMLAH = 999; // kontrak: jumlah 1-999

const kunciSimpan = (token) => `sumping_keranjang_${token}`;
export const kunciBaris = (idVarian, catatan = "") => `${idVarian}|${catatan.trim()}`;

export function ambilKeranjang(token) {
  try {
    const data = JSON.parse(sessionStorage.getItem(kunciSimpan(token)) ?? "[]");
    return Array.isArray(data) ? data.filter((b) => b && b.menu_variant_id && b.jumlah > 0) : [];
  } catch {
    return [];
  }
}

export function simpanKeranjang(token, baris) {
  try {
    if (baris.length === 0) sessionStorage.removeItem(kunciSimpan(token));
    else sessionStorage.setItem(kunciSimpan(token), JSON.stringify(baris));
  } catch {
    /* storage tidak tersedia (mode privat) */
  }
}

/** Tambah `jumlah` ukuran ini; kalau baris yang sama sudah ada, jumlahnya ditambah */
export function tambahKeKeranjang(baris, { menu, varian, jumlah = 1, catatan = "" }) {
  const kunci = kunciBaris(varian.id, catatan);
  const ada = baris.find((b) => b.kunci === kunci);
  if (ada) return baris.map((b) => (b.kunci === kunci ? { ...b, jumlah: Math.min(MAKS_JUMLAH, b.jumlah + jumlah) } : b));
  if (baris.length >= MAKS_BARIS) return baris;
  return [
    ...baris,
    {
      kunci,
      menu_item_id: menu.id,
      menu_variant_id: varian.id,
      nama_menu: menu.nama,
      nama_varian: varian.nama,
      banyak_ukuran: menu.varian.length > 1,
      harga: varian.harga,
      jumlah: Math.min(MAKS_JUMLAH, jumlah),
      catatan: catatan.trim(),
    },
  ];
}

/** Ubah jumlah satu baris; 0 = hapus */
export function ubahJumlah(baris, kunci, jumlah) {
  if (jumlah <= 0) return baris.filter((b) => b.kunci !== kunci);
  return baris.map((b) => (b.kunci === kunci ? { ...b, jumlah: Math.min(MAKS_JUMLAH, jumlah) } : b));
}

/** Ubah catatan satu baris; kalau jadi sama dengan baris lain, keduanya digabung */
export function ubahCatatan(baris, kunci, catatan) {
  const sumber = baris.find((b) => b.kunci === kunci);
  if (!sumber) return baris;
  const kunciBaru = kunciBaris(sumber.menu_variant_id, catatan);
  const tujuan = baris.find((b) => b.kunci === kunciBaru && b.kunci !== kunci);
  if (tujuan) {
    return baris
      .filter((b) => b.kunci !== kunci)
      .map((b) => (b.kunci === kunciBaru ? { ...b, jumlah: Math.min(MAKS_JUMLAH, b.jumlah + sumber.jumlah) } : b));
  }
  return baris.map((b) => (b.kunci === kunci ? { ...b, kunci: kunciBaru, catatan: catatan.trim() } : b));
}

export const jumlahItem = (baris) => baris.reduce((s, b) => s + b.jumlah, 0);
export const totalKeranjang = (baris) => baris.reduce((s, b) => s + b.harga * b.jumlah, 0);
export const jumlahUkuranDiKeranjang = (baris, idVarian) =>
  baris.filter((b) => b.menu_variant_id === idVarian).reduce((s, b) => s + b.jumlah, 0);
export const jumlahMenuDiKeranjang = (baris, idMenu) =>
  baris.filter((b) => b.menu_item_id === idMenu).reduce((s, b) => s + b.jumlah, 0);

/** Isi body POST pesanan */
export const isiPesanan = (baris, catatan) => ({
  items: baris.map((b) => ({ menu_variant_id: b.menu_variant_id, jumlah: b.jumlah, ...(b.catatan && { catatan: b.catatan }) })),
  ...(catatan.trim() && { catatan: catatan.trim() }),
});

// QR meja yang di-scan HP ini, per kunjungan. Pesanan dikirim lewat QR (POST /public/tables/:qr_token/orders,
// membawa session_token yang didapat dari PIN), jadi hanya HP yang benar-benar scan QR di meja dan memasukkan PIN
// yang bisa memesan; link kunjungan yang diteruskan ke orang lain hanya bisa melihat.
// localStorage: tetap ada walau tab ditutup lalu dibuka lagi dari riwayat.
// Hanya pasangan kunjungan terakhir yang disimpan (satu HP duduk di satu meja), supaya kunci tidak menumpuk
// setiap kunjungan. Kunjungan lain yang masih berjalan pulih dengan scan ulang QR mejanya (HalamanScanMeja).
const AWALAN_QR = "sumping_qr_";
const kunciQr = (token) => `${AWALAN_QR}${token}`;

export function simpanQrMeja(tokenKunjungan, qrToken) {
  try {
    const kunci = kunciQr(tokenKunjungan);
    const lama = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(AWALAN_QR) && k !== kunci) lama.push(k);
    }
    for (const k of lama) localStorage.removeItem(k);
    localStorage.setItem(kunci, qrToken);
  } catch {
    /* abaikan */
  }
}

export function ambilQrMeja(tokenKunjungan) {
  try {
    return localStorage.getItem(kunciQr(tokenKunjungan));
  } catch {
    return null;
  }
}

// Kunjungan yang sudah dibuka HP ini lewat PIN, per QR meja. Scan ulang selama kunjungan itu masih aktif langsung
// masuk tanpa PIN; kunjungan yang sudah selesai dihapus, jadi grup berikutnya di meja itu tetap butuh PIN baru.
const kunciAksesMeja = (qrToken) => `sumping_meja_${qrToken}`;

export function simpanAksesMeja(qrToken, tokenKunjungan) {
  try {
    localStorage.setItem(kunciAksesMeja(qrToken), tokenKunjungan);
  } catch {
    /* abaikan */
  }
}

export function ambilAksesMeja(qrToken) {
  try {
    return localStorage.getItem(kunciAksesMeja(qrToken));
  } catch {
    return null;
  }
}

export function hapusAksesMeja(qrToken) {
  try {
    localStorage.removeItem(kunciAksesMeja(qrToken));
  } catch {
    /* abaikan */
  }
}
