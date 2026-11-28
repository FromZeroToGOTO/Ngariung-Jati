/**
 * Tes pemeriksa tanggal kiriman (src/utils/tanggal.js): tanggal yang tidak ada di kalender harus 400,
 * bukan lolos ke PostgreSQL lalu menjadi 500.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hariIniWib, skemaTanggal } from '../src/utils/tanggal.js';

test('tanggal kiriman: hanya YYYY-MM-DD yang benar-benar ada', () => {
  for (const sah of ['2026-11-22', '2028-02-29', '2026-12-31']) assert.equal(skemaTanggal.validate(sah).error, undefined, sah);
  for (const salah of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-11-22T00:00:00Z', '22-11-2026', '2026-1-5', '']) {
    assert.ok(skemaTanggal.validate(salah).error, salah);
  }
});

test('hari ini menurut WIB berformat YYYY-MM-DD', () => {
  assert.match(hariIniWib(), /^\d{4}-\d{2}-\d{2}$/);
});
