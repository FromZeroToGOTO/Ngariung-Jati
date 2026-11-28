/**
 * Tes manajemen meja (kontrak API kelompok B):
 *   GET /sessions/active, PATCH /sessions/:id/finish, PATCH /tables/:id/status,
 *   dan riwayat meja per kunjungan (dining_session_tables) yang tidak boleh hilang.
 *
 * Meja asli disembunyikan sementara (aktif = false) supaya hasilnya pasti, lalu dikembalikan di akhir.
 * Data uji: meja UM.., akun sm_..., pesanan/tagihan milik kunjungan di meja UM..
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');

const app = createApp();
const tiket = {};
const meja = {}; // nomor -> id
let mejaAsliAktif = [];

const MEJA_UJI = [
  { nomor: 'UM01', area: 'indoor', kapasitas: 4 },
  { nomor: 'UM02', area: 'indoor', kapasitas: 4 },
  { nomor: 'UM03', area: 'indoor', kapasitas: 6 },
  { nomor: 'UM11', area: 'saung', kapasitas: 6 },
];

const idKunjunganUji = () =>
  db('dining_sessions').whereIn('table_id', db('tables').where('nomor', 'like', 'UM%').select('id')).select('id');

/** Kunjungan uji beserta riwayat meja, pesanan, dan tagihannya dihapus; semua meja uji kosong */
const kosongkan = async () => {
  await db('bills').whereIn('dining_session_id', idKunjunganUji()).del();
  await db('orders').whereIn('dining_session_id', idKunjunganUji()).del();
  await db('dining_session_tables').whereIn('dining_session_id', idKunjunganUji()).del();
  await db('dining_sessions').whereIn('table_id', db('tables').where('nomor', 'like', 'UM%').select('id')).del();
  await db('tables').where('nomor', 'like', 'UM%').update({ gabung_dengan: null, status: 'kosong' });
};

const hapusDataUji = async () => {
  await kosongkan();
  await db('tables').where('nomor', 'like', 'UM%').del();
  await db('users').where('username', 'like', 'sm\\_%').del();
};

before(async () => {
  await hapusDataUji();
  mejaAsliAktif = await db('tables').where({ aktif: true }).pluck('id');
  if (mejaAsliAktif.length > 0) await db('tables').whereIn('id', mejaAsliAktif).update({ aktif: false });

  const akun = await db('users')
    .insert(
      ['penerima_tamu', 'waiters', 'kasir', 'dapur', 'manager'].map((peran) => ({
        nama: `SM ${peran}`,
        username: `sm_${peran}`,
        password_hash: 'x',
        peran,
      })),
    )
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) {
    tiket[peran] = jwt.sign({ peran }, env.jwtSecret, { subject: String(id), expiresIn: '1h' });
  }

  const baris = await db('tables')
    .insert(MEJA_UJI.map((m, i) => ({ ...m, qr_token: `umqrmeja${String(i).padStart(10, '0')}` })))
    .returning(['id', 'nomor']);
  for (const { id, nomor } of baris) meja[nomor] = id;
});

beforeEach(kosongkan);

after(async () => {
  await hapusDataUji();
  if (mejaAsliAktif.length > 0) await db('tables').whereIn('id', mejaAsliAktif).update({ aktif: true });
  await db.destroy();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const penerima = sebagai('penerima_tamu');

const dudukkan = async (nomorMeja, jumlahOrang = 4) => {
  const res = await penerima.post('/sessions', { table_ids: nomorMeja.map((n) => meja[n]), jumlah_orang: jumlahOrang });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};
const statusMeja = async (nomor) => (await db('tables').where({ id: meja[nomor] }).first()).status;

test('akses: tanpa login 401; dapur ditolak; waiters boleh ubah status meja tapi tidak menyelesaikan kunjungan', async () => {
  assert.equal((await request(app).get('/api/v1/sessions/active')).status, 401);
  assert.equal((await sebagai('dapur').get('/sessions/active')).status, 403);
  assert.equal((await sebagai('dapur').patch(`/tables/${meja.UM01}/status`, { status: 'perlu_dibersihkan' })).status, 403);
  assert.equal((await sebagai('kasir').get('/sessions/active')).status, 200);
  assert.equal((await sebagai('waiters').get('/sessions/active')).status, 200);

  const k = await dudukkan(['UM01']);
  assert.equal((await sebagai('waiters').patch(`/sessions/${k.id}/finish`)).status, 403);
  assert.equal((await sebagai('kasir').patch(`/sessions/${k.id}/finish`)).status, 200);
  assert.equal((await sebagai('waiters').patch(`/tables/${meja.UM01}/status`, { status: 'kosong' })).status, 200);
  assert.equal((await sebagai('manager').patch(`/tables/${meja.UM01}/status`, { status: 'perlu_dibersihkan' })).status, 200);
});

test('duduk: semua meja (utama dan gabungan) tercatat di riwayat, GET /sessions/active sesuai kontrak', async () => {
  const k = await dudukkan(['UM01', 'UM02'], 7);

  const riwayat = await db('dining_session_tables').where({ dining_session_id: k.id }).orderBy('table_id');
  assert.deepEqual(
    riwayat.map((r) => [r.table_id, r.utama]),
    [
      [meja.UM01, true],
      [meja.UM02, false],
    ],
  );

  const res = await penerima.get('/sessions/active');
  assert.equal(res.status, 200);
  const item = res.body.data.items.find((i) => i.id === k.id);
  assert.deepEqual(Object.keys(item).sort(), [
    'durasi_menit',
    'id',
    'jumlah_orang',
    'jumlah_pesanan',
    'meja',
    'status_tagihan',
    'waktu_duduk',
  ]);
  assert.deepEqual(item.meja, [
    { id: meja.UM01, nomor: 'UM01' },
    { id: meja.UM02, nomor: 'UM02' },
  ]);
  assert.equal(item.jumlah_orang, 7);
  assert.equal(item.durasi_menit, 0);
  assert.equal(item.jumlah_pesanan, 0);
  assert.equal(item.status_tagihan, 'belum_ada');
});

test('selesai: kunjungan selesai, semua meja perlu dibersihkan, gabungan dilepas, riwayat tetap ada', async () => {
  const k = await dudukkan(['UM01', 'UM02'], 7);
  // Seolah sudah duduk 50 menit (untuk memeriksa durasi yang disimpan)
  await db('dining_sessions')
    .where({ id: k.id })
    .update({ waktu_duduk: db.raw("now() - interval '50 minutes'") });

  const res = await penerima.patch(`/sessions/${k.id}/finish`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'selesai');
  assert.ok(res.body.data.waktu_selesai);
  assert.equal(res.body.data.durasi_menit, 50);
  assert.deepEqual(
    res.body.data.meja.map((m) => m.nomor),
    ['UM01', 'UM02'],
  );

  const mejaDb = await db('tables').whereIn('id', [meja.UM01, meja.UM02]).orderBy('nomor');
  assert.deepEqual(
    mejaDb.map((m) => [m.status, m.gabung_dengan]),
    [
      ['perlu_dibersihkan', null],
      ['perlu_dibersihkan', null],
    ],
  );

  const kunjungan = await db('dining_sessions').where({ id: k.id }).first();
  assert.equal(kunjungan.status, 'selesai');
  assert.equal(kunjungan.jumlah_orang, 7);
  // Data lama untuk model estimasi: kunjungan dan kedua mejanya masih tersimpan
  const riwayat = await db('dining_session_tables').where({ dining_session_id: k.id });
  assert.equal(riwayat.length, 2);

  const aktif = await penerima.get('/sessions/active');
  assert.equal(
    aktif.body.data.items.some((i) => i.id === k.id),
    false,
  );
  const daftar = await penerima.get('/tables');
  assert.equal(daftar.body.data.ringkasan.perlu_dibersihkan, 2);

  const lagi = await penerima.patch(`/sessions/${k.id}/finish`);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Kunjungan sudah selesai');
  assert.equal((await penerima.patch('/sessions/999999999/finish')).status, 404);
  assert.equal((await penerima.patch('/sessions/abc/finish')).status, 400);
});

test('selesai ditolak kalau ada pesanan yang belum lunas; boleh setelah dibatalkan atau dibayar', async () => {
  const k = await dudukkan(['UM03'], 5);
  const [pesanan] = await db('orders')
    .insert({ dining_session_id: k.id, sumber: 'waiters', status: 'diterima', waktu_masuk_dapur: db.fn.now() })
    .returning('*');

  const aktif = await penerima.get('/sessions/active');
  assert.equal(aktif.body.data.items.find((i) => i.id === k.id).jumlah_pesanan, 1);

  const ditolak = await penerima.patch(`/sessions/${k.id}/finish`);
  assert.equal(ditolak.status, 409);
  assert.equal(ditolak.body.message, 'Tagihan belum lunas');
  assert.equal(await statusMeja('UM03'), 'terisi');

  // Tagihan ada tetapi belum lunas: tetap ditolak
  const [tagihan] = await db('bills')
    .insert({
      dining_session_id: k.id,
      nomor: 'INV-20261128-9901',
      total: 100000,
      metode_split: 'tidak_dibagi',
      jumlah_bagian: 1,
    })
    .returning('*');
  assert.equal((await penerima.patch(`/sessions/${k.id}/finish`)).status, 409);
  assert.equal((await penerima.get('/sessions/active')).body.data.items.find((i) => i.id === k.id).status_tagihan, 'belum_lunas');

  await db('bills').where({ id: tagihan.id }).update({ status: 'lunas', waktu_lunas: db.fn.now() });
  assert.equal((await penerima.patch(`/sessions/${k.id}/finish`)).status, 200);

  // Kunjungan lain: pesanannya dibatalkan semua -> dianggap tanpa pesanan, boleh selesai
  await db('tables').where({ id: meja.UM03 }).update({ status: 'kosong' });
  const k2 = await dudukkan(['UM03'], 2);
  await db('orders').where({ id: pesanan.id }).update({ dining_session_id: k2.id });
  await db('orders')
    .where({ id: pesanan.id })
    .update({ status: 'dibatalkan', waktu_batal: db.fn.now(), alasan_batal: 'uji batal' });
  assert.equal((await penerima.patch(`/sessions/${k2.id}/finish`)).status, 200);
});

test('ubah status meja: perlu dibersihkan <-> kosong saja; terisi 400; perubahan lain 409', async () => {
  const ubah = (nomor, status) => penerima.patch(`/tables/${meja[nomor]}/status`, { status });

  const kotor = await ubah('UM01', 'perlu_dibersihkan');
  assert.equal(kotor.status, 200, JSON.stringify(kotor.body));
  assert.deepEqual(kotor.body.data, {
    id: meja.UM01,
    nomor: 'UM01',
    area: 'indoor',
    kapasitas: 4,
    status: 'perlu_dibersihkan',
    gabung_dengan: null,
  });

  // Meja kotor tidak disarankan
  const saran = await penerima.get('/tables/suggest?jumlah_orang=4');
  assert.notEqual(saran.body.data.meja[0]?.nomor, 'UM01');

  const bersih = await ubah('UM01', 'kosong');
  assert.equal(bersih.status, 200);
  assert.equal(bersih.body.data.status, 'kosong');

  const terisi = await ubah('UM01', 'terisi');
  assert.equal(terisi.status, 400);

  const sama = await ubah('UM01', 'kosong');
  assert.equal(sama.status, 409);

  await dudukkan(['UM02']);
  const dipakai = await ubah('UM02', 'kosong');
  assert.equal(dipakai.status, 409);
  assert.equal(await statusMeja('UM02'), 'terisi');

  assert.equal((await penerima.patch('/tables/999999999/status', { status: 'kosong' })).status, 404);
  assert.equal((await ubah('UM01', 'rusak')).status, 400);
  assert.equal((await penerima.patch(`/tables/${meja.UM01}/status`, {})).status, 400);
});

test('alur lengkap: duduk -> selesai -> dibersihkan -> meja bisa disarankan dan dipakai lagi', async () => {
  const k = await dudukkan(['UM11'], 6);
  assert.equal(await statusMeja('UM11'), 'terisi');
  assert.equal((await penerima.patch(`/sessions/${k.id}/finish`)).status, 200);
  assert.equal(await statusMeja('UM11'), 'perlu_dibersihkan');
  assert.equal((await penerima.patch(`/tables/${meja.UM11}/status`, { status: 'kosong' })).status, 200);

  const saran = await penerima.get('/tables/suggest?jumlah_orang=6&area=saung');
  assert.deepEqual(
    saran.body.data.meja.map((m) => m.nomor),
    ['UM11'],
  );
  const k2 = await dudukkan(['UM11'], 6);
  // Dua kunjungan di meja yang sama tersimpan berurutan di riwayat
  const riwayat = await db('dining_session_tables').where({ table_id: meja.UM11 }).orderBy('id');
  assert.deepEqual(
    riwayat.map((r) => r.dining_session_id),
    [k.id, k2.id],
  );
});
