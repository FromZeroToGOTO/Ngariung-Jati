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

export const env = {
  nodeEnv,
  isProduction,
  isTest,
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL', isTest ? 'postgres://sumping:sumping@localhost:5434/sumping' : undefined),
  jwtSecret: periksaJwtSecret(required('JWT_SECRET', isTest ? 'test-secret' : undefined)),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
  trustProxy: bacaTrustProxy(process.env.TRUST_PROXY),
  aiServiceUrl: process.env.AI_SERVICE_URL ?? 'http://localhost:8001',
  aiServiceApiKey: process.env.AI_SERVICE_API_KEY ?? '',
};
