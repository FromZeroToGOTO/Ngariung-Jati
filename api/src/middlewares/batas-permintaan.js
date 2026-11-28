/**
 * Batas permintaan per perangkat untuk endpoint publik (kontrak API "Batas percobaan (429)"):
 *   POST /public/queue     5 kali dalam 10 menit per nomor HP + 50 kali dalam 10 menit per IP
 *   POST /public/bookings  5 kali dalam 10 menit per perangkat
 *
 * "Perangkat" = alamat IP (bawaan; bisa diganti lewat opsi `kunci`). Penghitung disimpan di memori server (sama seperti batas login):
 * sederhana dan cukup untuk satu server, hilang kalau server di-restart.
 * Berbeda dengan batas login, di sini SEMUA permintaan dihitung (berhasil maupun gagal),
 * supaya satu HP tidak bisa membanjiri antrean.
 */
import { HttpError } from '../utils/http-error.js';

/** Semua pembatas yang dibuat, supaya tes bisa mengosongkan semuanya */
const semuaCatatan = new Set();

/**
 * Pemakaian: router.post('/', batasPermintaan({ nama: 'antrean', maks: 5, jendelaMs: 600000 }), handler)
 * `kunci` (opsional) = apa yang dihitung, bawaan alamat IP. Contoh pesanan QR dihitung per meja:
 *   batasPermintaan({ ..., kunci: (req) => req.params.qr_token })
 */
export const batasPermintaan = ({
  nama,
  maks,
  jendelaMs,
  pesan = 'Terlalu banyak percobaan, coba lagi nanti',
  kunci: bacaKunci = (req) => req.ip,
}) => {
  /** ip -> [waktu permintaan...] */
  const catatan = new Map();
  semuaCatatan.add(catatan);

  // Bersihkan IP yang sudah lewat jendela supaya memori tidak terus bertambah
  setInterval(() => {
    const sekarang = Date.now();
    for (const [kunci, waktu] of catatan) {
      if (waktu.every((w) => sekarang - w >= jendelaMs)) catatan.delete(kunci);
    }
  }, jendelaMs).unref();

  return (req, _res, next) => {
    const kunci = `${nama}|${bacaKunci(req)}`;
    const sekarang = Date.now();
    const waktu = (catatan.get(kunci) ?? []).filter((w) => sekarang - w < jendelaMs);

    if (waktu.length >= maks) {
      catatan.set(kunci, waktu);
      const err = HttpError.tooManyRequests(pesan);
      err.retryAfter = Math.max(1, Math.ceil((waktu[0] + jendelaMs - sekarang) / 1000));
      return next(err);
    }

    waktu.push(sekarang);
    catatan.set(kunci, waktu);
    return next();
  };
};

/** Khusus tes: kosongkan semua hitungan */
export const resetBatasPermintaan = () => {
  for (const catatan of semuaCatatan) catatan.clear();
};
