/**
 * Penjaga endpoint /internal (kontrak API "Tiga jenis akses"): hanya untuk layanan AI, bukan browser.
 * Header yang diharapkan: X-API-Key: <INTERNAL_API_KEY>
 * Gagal -> 401 "API key tidak valid".
 *
 * - INTERNAL_API_KEY kosong di server = semua permintaan ditolak (tidak pernah "terbuka tanpa kunci").
 * - Perbandingan memakai timingSafeEqual atas hash SHA-256 kedua kunci, supaya lama proses tidak
 *   membocorkan berapa karakter awal yang sudah cocok, dan panjang kunci tidak perlu sama.
 * - Kunci dibaca dari env saat permintaan datang (bukan saat modul dimuat), jadi tes bisa mengubahnya.
 */
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';

const sidik = (teks) => crypto.createHash('sha256').update(teks).digest();

export const kunciCocok = (dikirim, seharusnya) =>
  typeof dikirim === 'string' &&
  dikirim !== '' &&
  seharusnya !== '' &&
  crypto.timingSafeEqual(sidik(dikirim), sidik(seharusnya));

export const wajibKunciInternal = (req, _res, next) => {
  if (!kunciCocok(req.get('x-api-key'), env.internalApiKey)) {
    return next(HttpError.unauthorized('API key tidak valid'));
  }
  return next();
};
