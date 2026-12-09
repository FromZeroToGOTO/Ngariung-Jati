/**
 * Pengiriman email (kode MFA dan tautan lupa password manager/kasir, 9 Des 2026). Gmail SMTP lewat nodemailer.
 *
 *   - tes: tidak mengirim apa pun, surat disimpan di `kotakSuratUji` supaya tes bisa membaca kodenya
 *   - dev tanpa SMTP_HOST: isi surat ditulis ke terminal API (memudahkan mencoba di laptop)
 *   - production tanpa SMTP_HOST: 503, karena kode tidak bisa sampai ke staf
 */
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { HttpError } from './http-error.js';

/** Khusus tes: surat terkirim, terbaru di akhir */
export const kotakSuratUji = [];

let pengirim;
const ambilPengirim = () => {
  pengirim ??= nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.port === 465,
    auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
  });
  return pengirim;
};

/** Sembunyikan sebagian email untuk ditampilkan: juanda@gmail.com -> ju****@gmail.com */
export const samarkanEmail = (email) => {
  const [nama, domain] = email.split('@');
  return `${nama.slice(0, 2)}${'*'.repeat(Math.max(2, nama.length - 2))}@${domain}`;
};

export const kirimEmail = async ({ ke, judul, teks }) => {
  if (env.isTest) {
    kotakSuratUji.push({ ke, judul, teks });
    return;
  }
  if (!env.smtp.host) {
    if (env.isProduction) throw new HttpError(503, 'Email belum disiapkan di server. Hubungi pengelola aplikasi');
    console.log(`\n[email dev] ke ${ke}\n  ${judul}\n  ${teks.replace(/\n/g, '\n  ')}\n`);
    return;
  }
  try {
    await ambilPengirim().sendMail({ from: env.smtp.from, to: ke, subject: judul, text: teks });
  } catch (err) {
    console.error('[email] gagal mengirim:', err.message);
    throw new HttpError(503, 'Email gagal dikirim. Coba lagi sebentar lagi');
  }
};
