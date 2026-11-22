const required = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Environment variable ${name} wajib diisi (lihat api/.env.example)`);
  }
  return value;
};

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isTest = nodeEnv === 'test';

export const env = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  isTest,
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL', isTest ? 'postgres://sumping:sumping@localhost:5434/sumping' : undefined),
  jwtSecret: required('JWT_SECRET', isTest ? 'test-secret' : undefined),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
  aiServiceUrl: process.env.AI_SERVICE_URL ?? 'http://localhost:8001',
  aiServiceApiKey: process.env.AI_SERVICE_API_KEY ?? '',
};
