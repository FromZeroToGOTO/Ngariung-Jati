/**
 * Tes dashboard manager (kontrak API kelompok K):
 *   GET /dashboard/manager, GET /dashboard/forecast, POST /dashboard/simulate
 *
 * Angka dashboard memakai DATA CONTOH docs/metrik-dashboard.md bagian 3 (hasil benarnya sudah dihitung tangan di
 * dokumen itu), dipindah ke tanggal 3 Maret 1999 supaya terpisah dari data lain. Layanan AI diganti server tiruan.
 * Data uji: meja DB*, menu "Uji DB", nomor HP 62899977..., akun db_*, dihapus di akhir. Pengaturan jam buka/tutup
 * dan batas terlambat dapur disimpan lalu dikembalikan.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// ----- Layanan AI tiruan -----
const ai = { mode: 'ok', prediksi: null, simulasi: null, permintaan: [] };
const serverAi = http.createServer((req, res) => {
  let isi = '';
  req.on('data', (potongan) => {
    isi += potongan;
  });
  req.on('end', () => {
    ai.permintaan.push({ url: req.url, kunci: req.headers['x-api-key'], body: JSON.parse(isi || '{}') });
    const kirim = (kode, body) =>
      res.writeHead(kode, { 'Content-Type': 'application/json' }).end(body === undefined ? '' : JSON.stringify(body));
    if (ai.mode === 'mati') kirim(503);
    else if (req.url === '/ai/crowd-forecast') kirim(200, ai.prediksi);
    else if (req.url === '/ai/simulate') kirim(200, ai.simulasi);
    else kirim(404, { detail: 'tidak ada' });
  });
});
await new Promise((selesai) => serverAi.listen(0, selesai));

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = `http://localhost:${serverAi.address().port}`;
process.env.AI_SERVICE_API_KEY = 'kunci-uji';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { hariIniWib } = await import('../src/utils/tanggal.js');

const app = createApp();
const TANGGAL = '1999-03-03';
const PENGATURAN_UJI = { 'restoran.jam_buka': '09:00', 'restoran.jam_tutup': '18:00', 'dapur.batas_terlambat_menit': 45 };
const tiket = {};
const meja = {};
let idVarian;
let simpananPengaturan = [];

const geser = (tanggal, hari) => new Date(Date.parse(`${tanggal}T00:00:00Z`) + hari * 86_400_000).toISOString().slice(0, 10);
/** "12:15" pada TANGGAL -> timestamptz WIB */
const pukul = (jam, tanggal = TANGGAL) => `${tanggal} ${jam}+07`;
const token = () => crypto.randomBytes(24).toString('base64url');

const hapusDataUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'DB%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idTagihan = db('bills').whereIn('dining_session_id', idKunjungan).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('surveys').whereIn('dining_session_id', idKunjungan).del();
  await db('payments').whereIn('bill_id', idTagihan).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('queue_entries').where('no_hp', 'like', '62899977%').del();
  await db('tables').where('nomor', 'like', 'DB%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji DB%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji DB%').del();
  await db('users').where('username', 'like', 'db\\_%').del();
};

/** Data contoh docs/metrik-dashboard.md bagian 3 */
const isiDataContoh = async () => {
  const antrean = [
    [4, 'duduk', null, '11:50', '12:10', '12:15', null],
    [2, 'duduk', null, '11:55', '12:25', '12:30', null],
    [6, 'hadir_sebagian', 4, '12:05', '12:35', '12:40', null],
    [3, 'dilewati', null, '12:20', '12:45', null, '12:50'],
    [2, 'batal', null, '12:40', null, null, '13:05'],
    [5, 'menunggu', null, '13:30', null, null, null],
  ];
  await db('queue_entries').insert(
    antrean.map(([jumlah, status, hadir, daftar, dipanggil, duduk, selesai], i) => ({
      tanggal: TANGGAL,
      nomor: i + 1,
      nama: `Uji DB ${i + 1}`,
      no_hp: `62899977000${i + 1}`,
      jumlah_orang: jumlah,
      status,
      jumlah_hadir: hadir,
      token: token(),
      waktu_daftar: pukul(daftar),
      waktu_dipanggil: dipanggil && pukul(dipanggil),
      waktu_duduk: duduk && pukul(duduk),
      waktu_selesai: selesai && pukul(selesai),
    })),
  );

  const kunjungan = [];
  for (const [nomor, orang, duduk, selesai] of [
    ['DB1', 2, '11:00', '12:00'],
    ['DB2', 4, '12:15', '13:20'],
    ['DB3', 2, '12:30', '14:00'],
    ['DB4', 4, '12:40', '14:00'],
  ]) {
    const [k] = await db('dining_sessions')
      .insert({
        table_id: meja[nomor].id,
        jumlah_orang: orang,
        token: token(),
        status: 'selesai',
        waktu_duduk: pukul(duduk),
        waktu_selesai: pukul(selesai),
      })
      .returning('id');
    kunjungan.push(k.id);
  }

  const pesanan = [
    [0, 'disajikan', '11:05', '11:25'],
    [1, 'disajikan', '12:20', '12:50'],
    [2, 'siap_saji', '12:35', '13:30'],
    [3, 'dimasak', '12:45', null],
    [3, 'dibatalkan', '12:50', null],
  ];
  const idPesanan = [];
  for (const [k, status, masuk, siap] of pesanan) {
    const [p] = await db('orders')
      .insert({
        dining_session_id: kunjungan[k],
        sumber: 'waiters',
        status,
        waktu_masuk_dapur: pukul(masuk),
        ...(status !== 'dibatalkan' && { waktu_dimasak: pukul(masuk) }),
        ...(siap && { waktu_siap: pukul(siap) }),
        ...(status === 'disajikan' && { waktu_disajikan: pukul(siap) }),
        ...(status === 'dibatalkan' && { waktu_batal: pukul('12:55'), alasan_batal: 'uji batal' }),
      })
      .returning('id');
    idPesanan.push(p.id);
  }
  const item = (p, nama, harga, jumlah, batal = false) => ({
    order_id: idPesanan[p],
    menu_variant_id: idVarian,
    nama_menu: nama,
    nama_varian: 'Reguler',
    harga_satuan: harga,
    jumlah,
    ...(batal && { dibatalkan: true, alasan_batal: 'uji batal', waktu_batal: pukul('13:00') }),
  });
  await db('order_items').insert([
    item(0, 'Nasi Liwet', 15000, 2),
    item(0, 'Es Teh Manis', 5000, 2),
    item(1, 'Bakakak Ayam Kampung', 120000, 1),
    item(1, 'Nasi Liwet', 15000, 4),
    item(1, 'Es Teh Manis', 5000, 3),
    item(1, 'Es Teh Manis', 5000, 1, true),
    item(2, 'Nila Bakar', 60000, 1),
    item(2, 'Nasi Liwet', 15000, 2),
    item(3, 'Bakakak Ayam Kampung', 120000, 1),
    item(3, 'Nasi Liwet', 15000, 4),
    item(4, 'Karedok', 15000, 1, true),
  ]);

  const tagihan = async (k, nomor, total, split, bagian, status, lunas) => {
    const [t] = await db('bills')
      .insert({
        dining_session_id: kunjungan[k],
        nomor,
        total,
        metode_split: split,
        jumlah_bagian: bagian,
        status,
        waktu_dibuat: pukul('11:55'),
        waktu_lunas: lunas && pukul(lunas),
      })
      .returning('id');
    return t.id;
  };
  const t1 = await tagihan(0, 'INV-19990303-0001', 40000, 'tidak_dibagi', 1, 'lunas', '12:00');
  const t2 = await tagihan(1, 'INV-19990303-0002', 200000, 'per_item', 2, 'lunas', '13:18');
  const t3 = await tagihan(2, 'INV-19990303-0003', 90000, 'tidak_dibagi', 1, 'belum_lunas', null);
  const bayar = (bill, ke, jumlah, metode, lokasi, waktu) => ({
    bill_id: bill,
    bagian_ke: ke,
    jumlah,
    metode,
    lokasi,
    status: waktu ? 'berhasil' : 'menunggu',
    waktu_bayar: waktu && pukul(waktu),
    kode_referensi: `SIM-UJIDB-${crypto.randomBytes(4).toString('hex')}`,
  });
  await db('payments').insert([
    bayar(t1, 1, 40000, 'tunai_kasir', 'kasir', '12:00'),
    bayar(t2, 1, 105000, 'qris_simulasi', 'meja', '13:15'),
    bayar(t2, 2, 95000, 'tunai_kasir', 'kasir', '13:18'),
    bayar(t3, 1, 90000, null, null, null),
  ]);

  await db('surveys').insert([
    { dining_session_id: kunjungan[0], rating: 5, status_analisis: 'tanpa_komentar', created_at: pukul('12:05') },
    { dining_session_id: kunjungan[1], rating: 4, status_analisis: 'tanpa_komentar', created_at: pukul('13:25') },
  ]);
};

before(async () => {
  await hapusDataUji();
  simpananPengaturan = await db('settings').whereIn('kunci', Object.keys(PENGATURAN_UJI)).select('kunci', 'nilai');
  for (const [kunci, nilai] of Object.entries(PENGATURAN_UJI)) {
    await db('settings').where({ kunci }).update({ nilai: JSON.stringify(nilai) });
  }
  for (const peran of ['manager', 'kasir']) {
    const [u] = await db('users').insert({ nama: `DB ${peran}`, username: `db_${peran}`, password_hash: 'x', peran }).returning('id');
    tiket[peran] = jwt.sign({ peran, mfa: true }, env.jwtSecret, { subject: String(u.id), expiresIn: '1h' });
  }
  const baris = await db('tables')
    .insert(['DB1', 'DB2', 'DB3', 'DB4', 'DB5', 'DB6'].map((nomor) => ({ nomor, area: 'saung', kapasitas: 4, qr_token: `dbqr${token()}` })))
    .returning(['id', 'nomor']);
  for (const m of baris) meja[m.nomor] = m;
  const [m] = await db('menu_items').insert({ nama: 'Uji DB Menu', kategori: 'makanan', kelas_masak: 'cepat' }).returning('id');
  [{ id: idVarian }] = await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Reguler', harga: 1000 }).returning('id');
  await isiDataContoh();
});

beforeEach(() => {
  Object.assign(ai, { mode: 'ok', prediksi: null, simulasi: null, permintaan: [] });
});

after(async () => {
  await hapusDataUji();
  for (const { kunci, nilai } of simpananPengaturan) {
    await db('settings').where({ kunci }).update({ nilai: JSON.stringify(nilai) });
  }
  await db.destroy();
  serverAi.close();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const manager = sebagai('manager');

// ------------------------------------------------------------------ GET /dashboard/manager

test('dashboard: angka data contoh docs/metrik-dashboard.md', async () => {
  const res = await manager.get(`/dashboard/manager?tanggal=${TANGGAL}`);
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.equal(d.tanggal, TANGGAL);
  assert.deepEqual(d.kunjungan, { grup: 4, orang: 12, rata_rata_per_grup: 3 });
  assert.deepEqual(d.antrean, { total_daftar: 6, duduk: 3, dilewati: 1, batal: 1, rata_rata_tunggu_menit: 32 });
  assert.deepEqual(d.dapur, { pesanan: 4, rata_rata_masak_menit: 35, terlambat: 2, batas_terlambat_menit: 45 });
  assert.deepEqual(d.pendapatan_simulasi, { total: 240000, qris: 105000, tunai: 135000 });
  assert.deepEqual(d.menu_terlaris, [
    { nama: 'Nasi Liwet', jumlah: 12 },
    { nama: 'Es Teh Manis', jumlah: 5 },
    { nama: 'Bakakak Ayam Kampung', jumlah: 2 },
  ]);
  assert.deepEqual(d.survei, { jumlah: 2, rata_rata_rating: 4.5 });

  // 9 baris (09:00-17:00), termasuk yang nol. Dokumen membuka dashboard pukul 13:45 sehingga 14:00-17:00 = 0;
  // di sini "sekarang" sudah lewat jauh, jadi tamu no. 6 (daftar 13:30, masih menunggu) terhitung di jam-jam itu
  assert.deepEqual(
    d.per_jam.map((p) => [p.jam, p.grup_datang, p.antrean]),
    [
      ['09:00', 0, 0],
      ['10:00', 0, 0],
      ['11:00', 1, 0],
      ['12:00', 3, 2],
      ['13:00', 0, 1],
      ['14:00', 0, 1],
      ['15:00', 0, 1],
      ['16:00', 0, 1],
      ['17:00', 0, 1],
    ],
  );
  assert.equal(
    d.per_jam.reduce((s, p) => s + p.grup_datang, 0),
    d.kunjungan.grup,
    'pemeriksaan silang dokumen: jumlah grup_datang = kunjungan.grup',
  );
});

test('dashboard: tanggal tanpa data -> rata-rata null, jumlah 0, sumbu jam tetap penuh', async () => {
  const d = (await manager.get(`/dashboard/manager?tanggal=${geser(TANGGAL, 1)}`)).body.data;
  assert.deepEqual(d.kunjungan, { grup: 0, orang: 0, rata_rata_per_grup: null });
  assert.equal(d.antrean.rata_rata_tunggu_menit, null);
  assert.equal(d.dapur.rata_rata_masak_menit, null);
  assert.deepEqual(d.pendapatan_simulasi, { total: 0, qris: 0, tunai: 0 });
  assert.deepEqual(d.menu_terlaris, []);
  assert.deepEqual(d.survei, { jumlah: 0, rata_rata_rating: null });
  assert.equal(d.per_jam.length, 9);
  assert.ok(d.per_jam.every((p) => p.grup_datang === 0 && p.antrean === 0));
});

test('dashboard: okupansi dihitung dari meja yang sedang terisi, termasuk meja gabungan', async () => {
  const [k] = await db('dining_sessions').insert({ table_id: meja.DB5.id, jumlah_orang: 7, token: token() }).returning('id');
  await db('tables').where({ id: meja.DB5.id }).update({ status: 'terisi' });
  await db('tables').where({ id: meja.DB6.id }).update({ status: 'terisi', gabung_dengan: meja.DB5.id });
  try {
    const { terpakai, total } = await db('tables')
      .where({ aktif: true })
      .first(db.raw("count(*) FILTER (WHERE status = 'terisi')::int AS terpakai"), db.raw('count(*)::int AS total'));
    const { meja: m } = (await manager.get(`/dashboard/manager?tanggal=${TANGGAL}`)).body.data;
    assert.ok(terpakai >= 2, 'DB5 dan DB6 (gabungan) sama-sama terpakai');
    assert.deepEqual(m, { okupansi_sekarang_persen: Math.round((terpakai / total) * 10_000) / 100, terpakai, total });
  } finally {
    await db('tables').whereIn('id', [meja.DB5.id, meja.DB6.id]).update({ status: 'kosong', gabung_dengan: null });
    await db('dining_sessions').where({ id: k.id }).del();
  }
});

test('dashboard: hanya manager, tanggal harus ada dan tidak di masa depan, bawaan hari ini', async () => {
  assert.equal((await sebagai('kasir').get('/dashboard/manager')).status, 403);
  assert.equal((await request(app).get('/api/v1/dashboard/manager')).status, 401);
  assert.equal((await manager.get('/dashboard/manager?tanggal=1999-02-30')).status, 400);
  assert.equal((await manager.get(`/dashboard/manager?tanggal=${geser(hariIniWib(), 1)}`)).status, 400);
  assert.equal((await manager.get('/dashboard/manager')).body.data.tanggal, hariIniWib());
});

// ------------------------------------------------------------------ GET /dashboard/forecast

test('prediksi: jawaban AI diteruskan untuk jam buka saja, dengan riwayat per jam 8 minggu', async () => {
  // Satu kunjungan uji 7 hari lalu pukul 12.30 WIB, supaya pasti ada di riwayat
  const sepekanLalu = geser(hariIniWib(), -7);
  const [k] = await db('dining_sessions')
    .insert({ table_id: meja.DB5.id, jumlah_orang: 3, token: token(), status: 'selesai', waktu_duduk: pukul('12:30', sepekanLalu), waktu_selesai: pukul('13:30', sepekanLalu) })
    .returning('id');
  try {
    const besok = geser(hariIniWib(), 1);
    ai.prediksi = {
      tanggal: besok,
      per_jam: ['08:00', '12:00', '13:00', '20:00'].map((jam, i) => ({ jam, prediksi_grup: 10 + i, batas_bawah: 8 + i, batas_atas: 14 + i })),
      total_prediksi_orang: 310,
      model_versi: 'uji',
    };
    const res = await manager.get('/dashboard/forecast');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, {
      tersedia: true,
      sumber: 'ai',
      tanggal: besok,
      per_jam: [
        { jam: '12:00', prediksi_grup: 11, rentang: [9, 15] },
        { jam: '13:00', prediksi_grup: 12, rentang: [10, 16] },
      ],
      total_prediksi_orang: 310,
    });
    const [p] = ai.permintaan;
    assert.deepEqual([p.url, p.kunci, p.body.tanggal], ['/ai/crowd-forecast', 'kunci-uji', besok]);
    const baris = p.body.riwayat.find((r) => r.tanggal === sepekanLalu && r.jam === '12:00');
    assert.ok(baris && baris.grup_datang >= 1 && baris.orang_datang >= 3, 'riwayat memuat kunjungan uji');
    assert.equal(p.body.riwayat.some((r) => r.tanggal >= hariIniWib()), false, 'riwayat sampai kemarin');
  } finally {
    await db('dining_sessions').where({ id: k.id }).del();
  }
});

test('prediksi: AI mati atau jawabannya rusak -> cadangan rata-rata hari yang sama 4 minggu, data kurang -> tidak tersedia', async () => {
  const tanggal = geser(hariIniWib(), 7); // hari yang sama dengan 7, 14, 21, 28 hari lalu
  const pekan = [7, 14, 21, 28].map((n) => geser(hariIniWib(), -n));
  const kunjunganLain = await db('dining_sessions')
    .whereIn(db.raw("(waktu_duduk AT TIME ZONE 'Asia/Jakarta')::date"), pekan)
    .count('* as n')
    .first();

  ai.mode = 'mati';
  if (kunjunganLain.n === 0) {
    const kosong = (await manager.get(`/dashboard/forecast?tanggal=${tanggal}`)).body.data;
    assert.deepEqual(kosong, { tersedia: false, tanggal, pesan: 'Data belum cukup untuk prediksi' });
  }

  // 3 dari 4 minggu ada kunjungan pukul 10.xx WIB: 2, 4, dan 3 grup (minggu ke-3 kosong)
  const id = [];
  for (const [n, grup] of [
    [0, 2],
    [1, 4],
    [3, 3],
  ]) {
    for (let g = 0; g < grup; g += 1) {
      const nomor = ['DB1', 'DB2', 'DB3', 'DB4'][g];
      const [k] = await db('dining_sessions')
        .insert({ table_id: meja[nomor].id, jumlah_orang: 2, token: token(), status: 'selesai', waktu_duduk: pukul('10:15', pekan[n]), waktu_selesai: pukul('11:00', pekan[n]) })
        .returning('id');
      id.push(k.id);
    }
  }
  try {
    for (const mode of ['mati', 'rusak']) {
      ai.mode = mode === 'mati' ? 'mati' : 'ok';
      ai.prediksi = { tanggal, per_jam: [{ jam: '10:00', prediksi_grup: 5, batas_bawah: 9, batas_atas: 7 }], total_prediksi_orang: 10 };
      const d = (await manager.get(`/dashboard/forecast?tanggal=${tanggal}`)).body.data;
      assert.deepEqual([d.tersedia, d.sumber, d.per_jam.length], [true, 'cadangan', 9], mode);
      if (kunjunganLain.n === 0) {
        assert.deepEqual(d.per_jam.find((p) => p.jam === '10:00'), { jam: '10:00', prediksi_grup: 3, rentang: [2, 4] }, mode);
        assert.deepEqual(d.per_jam.find((p) => p.jam === '12:00'), { jam: '12:00', prediksi_grup: 0, rentang: [0, 0] }, mode);
        assert.equal(d.total_prediksi_orang, 6, `${mode}: rata-rata (4 + 8 + 6) orang per hari`);
      }
    }
  } finally {
    await db('dining_sessions').whereIn('id', id).del();
  }

  for (const salah of [geser(hariIniWib(), -1), geser(hariIniWib(), 31), '2026-02-30']) {
    assert.equal((await manager.get(`/dashboard/forecast?tanggal=${salah}`)).status, 400, salah);
  }
  assert.equal((await sebagai('kasir').get('/dashboard/forecast')).status, 403);
});

// ------------------------------------------------------------------ POST /dashboard/simulate

test('simulasi: kondisi sekarang dikirim ke AI; AI mati atau jawaban rusak -> 200 tidak tersedia', async () => {
  const tanggal = geser(hariIniWib(), 3);
  ai.simulasi = {
    sebelum: { rata_rata_tunggu_menit: 28, antrean_terpanjang: 14 },
    sesudah: { rata_rata_tunggu_menit: 19, antrean_terpanjang: 9 },
    kesimpulan: '  Tambahan 3 meja menurunkan rata-rata tunggu sekitar 9 menit.  ',
    model_versi: 'uji',
  };
  const res = await manager.post('/dashboard/simulate', { tanggal, tambah_meja: 3, kenaikan_pengunjung_persen: 20 });
  assert.equal(res.status, 200);
  const d = res.body.data;
  assert.deepEqual([d.tersedia, d.sumber, d.kesimpulan], [true, 'ai', 'Tambahan 3 meja menurunkan rata-rata tunggu sekitar 9 menit.']);
  assert.deepEqual(d.sebelum, { rata_rata_tunggu_menit: 28, antrean_terpanjang: 14 });
  assert.deepEqual(d.skenario, { tambah_meja: 3, kenaikan_pengunjung_persen: 20 });

  const { jumlah, kapasitas } = await db('tables')
    .where({ aktif: true })
    .first(db.raw('count(*)::int AS jumlah'), db.raw('coalesce(sum(kapasitas), 0)::int AS kapasitas'));
  const [p] = ai.permintaan;
  assert.equal(p.url, '/ai/simulate');
  assert.deepEqual(p.body.skenario, { tambah_meja: 3, kenaikan_pengunjung_persen: 20 });
  assert.deepEqual([p.body.kondisi_sekarang.jumlah_meja, p.body.kondisi_sekarang.kapasitas_total], [jumlah, kapasitas]);
  assert.ok(p.body.kondisi_sekarang.rata_rata_lama_duduk_menit > 0 && p.body.kondisi_sekarang.rata_rata_lama_duduk_menit <= 300);
  assert.ok(p.body.kondisi_sekarang.rata_rata_orang_per_grup > 0);

  ai.simulasi = { ...ai.simulasi, kesimpulan: '   ' };
  const rusak = (await manager.post('/dashboard/simulate', { tanggal, tambah_meja: 1 })).body.data;
  assert.deepEqual([rusak.tersedia, rusak.pesan], [false, 'Layanan simulasi sedang tidak tersedia']);
  ai.mode = 'mati';
  const mati = await manager.post('/dashboard/simulate', { tanggal, kenaikan_pengunjung_persen: 50 });
  assert.equal(mati.status, 200, 'AI mati tidak membuat endpoint gagal');
  assert.equal(mati.body.data.tersedia, false);

  for (const body of [
    {},
    { tanggal, tambah_meja: 51 },
    { tanggal, tambah_meja: 1.5 },
    { tanggal, kenaikan_pengunjung_persen: 301 },
    { tanggal: '2026-02-30' },
    { tanggal, tambah_meja: -jumlah },
  ]) {
    assert.equal((await manager.post('/dashboard/simulate', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await sebagai('kasir').post('/dashboard/simulate', { tanggal })).status, 403);
});
