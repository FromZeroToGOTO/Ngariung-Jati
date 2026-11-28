/**
 * Tes pengaman konfigurasi deploy (langkah 9). Setiap kasus menjalankan Node baru dengan environment
 * berbeda, karena env.js dibaca sekali saat dimuat.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const SECRET_KUAT = 'a'.repeat(16) + 'b'.repeat(16) + 'c'.repeat(16);

/** Muat env.js dengan environment tertentu; kembalikan { ok, keluaran } */
const muatEnv = (variabel) => {
  const hasil = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "const { env } = await import('./src/config/env.js'); console.log(JSON.stringify(env.trustProxy));"],
    {
      env: { PATH: process.env.PATH, DATABASE_URL: 'postgres://x@localhost/x', ...variabel },
      encoding: 'utf8',
    },
  );
  return { ok: hasil.status === 0, keluaran: `${hasil.stdout}${hasil.stderr}` };
};

test('production menolak JWT_SECRET yang lemah atau nilai contoh', async (t) => {
  for (const secret of ['pendek', 'ganti-dengan-string-acak-panjang', 'test-secret']) {
    await t.test(secret, () => {
      const { ok, keluaran } = muatEnv({ NODE_ENV: 'production', JWT_SECRET: secret });
      assert.equal(ok, false);
      assert.match(keluaran, /JWT_SECRET terlalu lemah/);
    });
  }
});

test('production menerima JWT_SECRET acak yang panjang', () => {
  assert.equal(muatEnv({ NODE_ENV: 'production', JWT_SECRET: SECRET_KUAT }).ok, true);
});

test('laptop (development) tetap boleh secret pendek', () => {
  assert.equal(muatEnv({ NODE_ENV: 'development', JWT_SECRET: 'pendek' }).ok, true);
});

test('TRUST_PROXY: kosong = false, angka = angka, "true" ditolak', () => {
  const dasar = { NODE_ENV: 'development', JWT_SECRET: 'x' };
  assert.equal(muatEnv(dasar).keluaran.trim(), 'false');
  assert.equal(muatEnv({ ...dasar, TRUST_PROXY: '1' }).keluaran.trim(), '1');
  const benar = muatEnv({ ...dasar, TRUST_PROXY: 'true' });
  assert.equal(benar.ok, false);
  assert.match(benar.keluaran, /TRUST_PROXY=true tidak aman/);
});

test('production menolak INTERNAL_API_KEY yang sama dengan AI_SERVICE_API_KEY', () => {
  const dasar = { NODE_ENV: 'production', JWT_SECRET: SECRET_KUAT };
  const sama = muatEnv({ ...dasar, AI_SERVICE_API_KEY: SECRET_KUAT, INTERNAL_API_KEY: SECRET_KUAT });
  assert.equal(sama.ok, false);
  assert.match(sama.keluaran, /INTERNAL_API_KEY harus berbeda/);
  assert.equal(muatEnv({ ...dasar, AI_SERVICE_API_KEY: SECRET_KUAT, INTERNAL_API_KEY: `${SECRET_KUAT}x` }).ok, true);
  assert.equal(muatEnv({ ...dasar, AI_SERVICE_API_KEY: '', INTERNAL_API_KEY: '' }).ok, true, 'keduanya kosong boleh');
});

test('production menolak kunci antarlayanan yang pendek atau masih nilai contoh', async (t) => {
  const dasar = { NODE_ENV: 'production', JWT_SECRET: SECRET_KUAT };
  const kasus = [
    ['AI_SERVICE_API_KEY', { AI_SERVICE_API_KEY: 'pendek' }],
    ['AI_SERVICE_API_KEY', { AI_SERVICE_API_KEY: `ganti-dengan-api-key-antarlayanan${'x'.repeat(20)}` }],
    ['INTERNAL_API_KEY', { INTERNAL_API_KEY: 'kunci-internal' }],
    ['INTERNAL_API_KEY', { INTERNAL_API_KEY: 'ganti-dengan-api-key-internal-yang-berbeda' }],
  ];
  for (const [nama, variabel] of kasus) {
    await t.test(JSON.stringify(variabel), () => {
      const { ok, keluaran } = muatEnv({ ...dasar, ...variabel });
      assert.equal(ok, false);
      assert.match(keluaran, new RegExp(`${nama} terlalu lemah`));
    });
  }
  assert.equal(muatEnv({ NODE_ENV: 'development', JWT_SECRET: 'x', INTERNAL_API_KEY: 'pendek' }).ok, true, 'laptop boleh pendek');
});
