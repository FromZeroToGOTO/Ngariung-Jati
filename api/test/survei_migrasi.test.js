import { test, after } from 'node:test';
import assert from 'node:assert/strict';

// Migration 006: aturan sentimen dan kategori survei yang baru dijaga oleh database
process.env.NODE_ENV = 'test';
const { db } = await import('../src/db/knex.js');

after(() => db.destroy());

// Coba simpan satu survei di dalam transaksi yang selalu dibatalkan (tidak meninggalkan data).
// Meja dibuat sendiri di transaksi karena CI hanya menjalankan migrate (tanpa seed), jadi tabel tables kosong.
const cobaSimpan = async (kolom) => {
  const trx = await db.transaction();
  try {
    const [meja] = await trx('tables')
      .insert({ nomor: 'UJI006', area: 'indoor', kapasitas: 4, qr_token: 'uji-migrasi-006-qr-acak' })
      .returning('id');
    const [sesi] = await trx('dining_sessions')
      .insert({ table_id: meja.id, jumlah_orang: 2, token: 'uji-migrasi-006-token-acak' })
      .returning('id');
    await trx('surveys').insert({ dining_session_id: sesi.id, rating: 4, ...kolom });
    return true;
  } catch (err) {
    if (err.code === '23514') return false; // check_violation
    throw err;
  } finally {
    await trx.rollback();
  }
};

test('sentimen campuran diterima, netral ditolak', async () => {
  assert.equal(await cobaSimpan({ komentar: 'Enak tapi lama', sentimen: 'campuran' }), true);
  assert.equal(await cobaSimpan({ komentar: 'Biasa', sentimen: 'netral' }), false);
});

test('kategori baru diterima, kategori lama ditolak', async () => {
  assert.equal(
    await cobaSimpan({ komentar: 'Mahal dan gerah', kategori: ['harga', 'suasana_tempat', 'lokasi_akses'] }),
    true,
  );
  assert.equal(await cobaSimpan({ komentar: 'Kotor', kategori: ['kebersihan'] }), false);
  assert.equal(await cobaSimpan({ komentar: 'Enak', kategori: ['rasa'] }), false);
});

test('status tanpa_komentar diterima tanpa sentimen', async () => {
  assert.equal(await cobaSimpan({ status_analisis: 'tanpa_komentar' }), true);
});
