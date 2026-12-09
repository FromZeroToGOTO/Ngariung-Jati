import { urlDatabaseUji } from './database-uji.js';

const required = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Environment variable ${name} wajib diisi (lihat api/.env.example)`);
  }
  return value;
};

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isTest = nodeEnv === 'test';
const isProduction = nodeEnv === 'production';

/**
 * TRUST_PROXY: berapa lapis proxy (misalnya Caddy) di depan server, supaya req.ip berisi IP
 * pengguna asli, bukan IP proxy. Penting untuk batas percobaan login.
 *   kosong/false -> tidak percaya proxy (laptop)
 *   1            -> satu proxy di depan (Caddy di server yang sama). JANGAN "true": header bisa dipalsukan.
 */
const bacaTrustProxy = (nilai) => {
  if (nilai === undefined || nilai === '' || nilai === 'false') return false;
  if (/^\d+$/.test(nilai)) return Number(nilai);
  if (nilai === 'true') {
    throw new Error('TRUST_PROXY=true tidak aman (alamat IP bisa dipalsukan). Isi jumlah proxy, misalnya 1.');
  }
  return nilai; // misalnya "loopback"
};

/** Di production, JWT_SECRET wajib panjang dan bukan contoh dari .env.example */
const CONTOH_SECRET = ['ganti-dengan-string-acak-panjang', 'test-secret', 'ci-secret'];
const periksaJwtSecret = (secret) => {
  if (isProduction && (secret.length < 32 || CONTOH_SECRET.includes(secret))) {
    throw new Error(
      'JWT_SECRET terlalu lemah untuk production: minimal 32 karakter acak dan bukan nilai contoh. ' +
        "Buat dengan: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"",
    );
  }
  return secret;
};

/**
 * INTERNAL_API_KEY: kunci yang dipakai LAYANAN AI saat memanggil backend (GET /internal/live-status).
 * Kosong -> semua /internal ditolak 401. Di production kunci ini wajib berbeda dari AI_SERVICE_API_KEY
 * (kunci arah sebaliknya), supaya bocornya satu kunci tidak membuka dua arah sekaligus.
 */
const periksaKunciInternal = (kunci, kunciAi) => {
  if (isProduction && kunci !== '' && kunci === kunciAi) {
    throw new Error('INTERNAL_API_KEY harus berbeda dari AI_SERVICE_API_KEY (lihat api/.env.example).');
  }
  return periksaKunciAntarlayanan('INTERNAL_API_KEY', kunci);
};

/**
 * Di production, kunci antarlayanan yang diisi wajib panjang (min 32) dan bukan contoh .env.example
 * ("ganti-dengan-..."), sama seperti JWT_SECRET. Kosong tetap boleh: fitur AI dianggap mati.
 */
const periksaKunciAntarlayanan = (nama, kunci) => {
  if (isProduction && kunci !== '' && (kunci.length < 32 || kunci.startsWith('ganti-dengan'))) {
    throw new Error(
      `${nama} terlalu lemah untuk production: minimal 32 karakter acak dan bukan nilai contoh. ` +
        "Buat dengan: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  return kunci;
};

const aiServiceApiKey = periksaKunciAntarlayanan('AI_SERVICE_API_KEY', process.env.AI_SERVICE_API_KEY ?? '');

export const env = {
  nodeEnv,
  isProduction,
  isTest,
  port: Number(process.env.PORT ?? 3000),
  // Tes memakai database terpisah (sumping_test di laptop), BUKAN database dev: lihat database-uji.js
  databaseUrl: isTest ? urlDatabaseUji() : required('DATABASE_URL'),
  jwtSecret: periksaJwtSecret(required('JWT_SECRET', isTest ? 'test-secret' : undefined)),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
  // Alamat web untuk pelanggan, dipakai membuat link QR meja (GET /tables/qr): <WEB_PUBLIC_URL>/m/<qr_token>
  webPublicUrl: (process.env.WEB_PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  trustProxy: bacaTrustProxy(process.env.TRUST_PROXY),
  aiServiceUrl: process.env.AI_SERVICE_URL ?? 'http://localhost:8001',
  aiServiceApiKey,
  internalApiKey: periksaKunciInternal(process.env.INTERNAL_API_KEY ?? '', aiServiceApiKey),
  // Email untuk kode MFA dan lupa password manager/kasir (9 Des). SMTP_HOST kosong: di dev kode ditulis ke
  // terminal API, di production pengiriman gagal (503). Tes memakai kotak surat di memori (utils/email.js).
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: Number(process.env.SMTP_PORT ?? 465),
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.EMAIL_FROM || process.env.SMTP_USER || 'Sumping.ai <no-reply@sumping.local>',
  },
};
