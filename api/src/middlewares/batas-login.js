/**
 * Batas percobaan login (kontrak API: 5 kali gagal dalam 15 menit -> 429).
 *
 * Penghitung disimpan di memori server (disepakati 22 Nov): sederhana dan cukup untuk satu server.
 * Hitungan hilang kalau server di-restart. Kunci hitungan = alamat IP + username (sudah dirapikan Joi:
 * huruf kecil, tanpa spasi), jadi satu orang yang salah password tidak mengunci staf lain di HP berbeda.
 *
 * Dua hal penting:
 *   1. Percobaan dihitung SAAT DIMULAI (sebelum bcrypt), bukan setelah selesai. Kalau tidak, 40 tebakan
 *      yang dikirim bersamaan akan lolos semua karena belum ada kegagalan yang tercatat.
 *   2. Setelah gagal ke-5, akun terkunci 15 menit PENUH sejak kegagalan ke-5 (sesuai pesan 429).
 *      Kegagalan yang lebih lama dari 15 menit tidak dihitung lagi.
 */
import { HttpError } from '../utils/http-error.js';

const MAKS_GAGAL = 5;
const JENDELA_MS = 15 * 60 * 1000;

/** kunci -> { gagal: [waktu...], sedangDiproses: angka, terkunciSampai: waktu } */
const catatan = new Map();

const ambilData = (kunci, sekarang) => {
  let data = catatan.get(kunci);
  if (!data) {
    data = { gagal: [], sedangDiproses: 0, terkunciSampai: 0 };
    catatan.set(kunci, data);
  }
  // Buang kegagalan yang sudah lebih dari 15 menit
  data.gagal = data.gagal.filter((waktu) => sekarang - waktu < JENDELA_MS);
  return data;
};

const tolak = (detik) => {
  const err = HttpError.tooManyRequests('Terlalu banyak percobaan login, coba lagi 15 menit lagi');
  err.retryAfter = Math.max(1, Math.ceil(detik));
  return err;
};

/**
 * Panggil di AWAL handler login (setelah validasi). Melempar 429 kalau sudah melewati batas.
 * Mengembalikan objek percobaan; panggil tepat SATU dari: .berhasil(), .gagal(), .batal().
 * Seluruh fungsi ini sinkron, jadi aman walau banyak permintaan datang bersamaan (Node satu thread).
 */
export const mulaiPercobaanLogin = (req) => {
  const kunci = `${req.ip}|${req.body.username}`;
  const sekarang = Date.now();
  const data = ambilData(kunci, sekarang);

  if (data.terkunciSampai > sekarang) throw tolak((data.terkunciSampai - sekarang) / 1000);
  // Kegagalan + percobaan yang masih berjalan sudah mencapai batas: tolak dulu
  if (data.gagal.length + data.sedangDiproses >= MAKS_GAGAL) {
    const tunggu = data.gagal.length > 0 ? data.gagal[0] + JENDELA_MS - sekarang : 1000;
    throw tolak(tunggu / 1000);
  }

  data.sedangDiproses += 1;
  let selesai = false;
  const tutup = () => {
    if (selesai) return false;
    selesai = true;
    data.sedangDiproses -= 1;
    return true;
  };

  return {
    /** Login berhasil: semua catatan untuk kunci ini dihapus */
    berhasil() {
      if (tutup()) catatan.delete(kunci);
    },
    /** Username/password salah (401): dicatat sebagai kegagalan */
    gagal() {
      if (!tutup()) return;
      const waktu = Date.now();
      data.gagal.push(waktu);
      if (data.gagal.length >= MAKS_GAGAL) data.terkunciSampai = waktu + JENDELA_MS;
    },
    /** Selesai tanpa dihitung gagal (misalnya akun nonaktif 403, atau error server) */
    batal() {
      tutup();
    },
  };
};

/** Khusus tes: kosongkan semua hitungan */
export const resetBatasLogin = () => catatan.clear();

// Bersihkan catatan yang sudah tidak berguna setiap 15 menit supaya memori tidak terus bertambah.
// unref(): pembersih ini tidak menahan proses Node tetap hidup (penting untuk tes dan shutdown)
setInterval(() => {
  const sekarang = Date.now();
  for (const [kunci, data] of catatan) {
    const masihAdaGagal = data.gagal.some((waktu) => sekarang - waktu < JENDELA_MS);
    if (!masihAdaGagal && data.sedangDiproses === 0 && data.terkunciSampai <= sekarang) catatan.delete(kunci);
  }
}, JENDELA_MS).unref();
