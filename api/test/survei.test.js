/**
 * Tes survei (kontrak API kelompok I dan "Kontrak layanan AI" no. 4):
 *   POST /public/sessions/:token/survey, GET /surveys, analisis AI di belakang layar + pengecek berkala.
 *
 * Yang diuji:
 *   - hanya setelah lunas, paling lambat 24 jam, satu kali per kunjungan (juga saat dua HP mengirim bersamaan)
 *   - validasi bintang 1-5 dan komentar maks 1000, field lain dibuang (survei anonim)
 *   - tanpa komentar: AI tidak dipanggil (`tanpa_komentar`); dengan komentar: AI hanya menerima isi survei
 *   - AI mati / jawaban di luar kontrak -> `gagal`, dicoba ulang pengecek berkala, paling banyak 3 percobaan
 *   - survei:baru hanya ke manager
 *   - GET /surveys: hanya manager, tanggal WIB, filter, ringkasan, nomor meja riwayat
 *
 * Layanan AI diganti server tiruan. Data uji: meja SV*, akun sv_*, survei bertanggal 1999, dihapus di akhir.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

// ----- Layanan AI tiruan (jalan sebelum modul aplikasi dimuat, karena env dibaca saat import) -----
const JAWABAN_AI = { sentimen: 'campuran', kategori: ['rasa_makanan', 'waktu_tunggu'], skor_sentimen: 0.55, model_versi: 'uji-v1' };
const ai = { mode: 'ok', jawaban: JAWABAN_AI, permintaan: [] };
const serverAi = http.createServer((req, res) => {
  let isi = '';
  req.on('data', (potongan) => {
    isi += potongan;
  });
  req.on('end', () => {
    ai.permintaan.push({ url: req.url, kunci: req.headers['x-api-key'], body: JSON.parse(isi || '{}') });
    const kirim = (kode, body) =>
      res.writeHead(kode, { 'Content-Type': 'application/json' }).end(body === undefined ? '' : JSON.stringify(body));
    if (ai.mode === 'mati') kirim(500);
    else kirim(200, ai.jawaban);
  });
});
await new Promise((selesai) => serverAi.listen(0, selesai));

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = `http://localhost:${serverAi.address().port}`;
process.env.AI_SERVICE_API_KEY = 'kunci-uji';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');
const { analisisSurveiTertunda, tungguAnalisis } = await import('../src/services/survei.service.js');
const { hariIniWib } = await import('../src/utils/tanggal.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'kasir', 'manager'];
const NOMOR_MEJA = ['SV1', 'SV2', 'SV3', 'SV4', 'SV5', 'SV6'];
const tiket = {};
const meja = {};
let server;
let realtime;
let alamat;
let urutTagihan = 0;
const semuaSoket = [];

const hapusKunjunganUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'SV%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  await db('surveys').whereIn('dining_session_id', idKunjungan).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'SV%').update({ gabung_dengan: null, status: 'kosong' });
};

const hapusDataUji = async () => {
  await hapusKunjunganUji();
  await db('tables').where('nomor', 'like', 'SV%').del();
  await db('users').where('username', 'like', 'sv\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `SV ${peran}`, username: `sv_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) {
    tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });
  }
  const baris = await db('tables')
    .insert(NOMOR_MEJA.map((nomor) => ({ nomor, area: 'saung', kapasitas: 4, qr_token: `svqr${crypto.randomBytes(18).toString('base64url')}` })))
    .returning(['id', 'nomor']);
  for (const m of baris) meja[m.nomor] = m;

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await tungguAnalisis();
  await hapusKunjunganUji();
  Object.assign(ai, { mode: 'ok', jawaban: JAWABAN_AI, permintaan: [] });
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await tungguAnalisis();
  await hapusDataUji();
  await db.destroy();
  serverAi.close();
});

/**
 * Kunjungan uji langsung di database. tagihan: 'lunas' | 'belum_lunas' | null.
 * jamLalu = berapa jam lalu tagihan lunas. selesai = kunjungan sudah diselesaikan.
 */
const kunjunganUji = async (nomor, { tagihan = 'lunas', jamLalu = 0, selesai = false } = {}) => {
  const [k] = await db('dining_sessions')
    .insert({
      table_id: meja[nomor].id,
      jumlah_orang: 2,
      token: crypto.randomBytes(24).toString('base64url'),
      ...(selesai && { status: 'selesai', waktu_selesai: db.fn.now() }),
    })
    .returning(['id', 'token']);
  if (tagihan) {
    urutTagihan += 1;
    const waktu = db.raw(`now() - interval '${jamLalu} hours'`);
    await db('bills').insert({
      dining_session_id: k.id,
      nomor: `INV-19990101-${String(urutTagihan).padStart(4, '0')}`,
      total: 50000,
      metode_split: 'tidak_dibagi',
      jumlah_bagian: 1,
      status: tagihan,
      waktu_dibuat: waktu,
      ...(tagihan === 'lunas' && { waktu_lunas: waktu }),
    });
  }
  return k;
};

const kirim = (token, body) => request(app).post(`/api/v1/public/sessions/${token}/survey`).send(body);
const lihat = async (token) => (await request(app).get(`/api/v1/public/sessions/${token}`)).body.data;
const survei = (id) => db('surveys').where({ id }).first();
const sebagai = (peran) => (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`);

const hubungkan = (peran) =>
  new Promise((selesai, gagal) => {
    const s = sambung(alamat, { auth: { token: tiket[peran] }, transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(s);
    s.on('connect', () => selesai(s));
    s.on('connect_error', gagal);
  });

// ------------------------------------------------------------------ POST /public/sessions/:token/survey

test('survei hanya setelah lunas, paling lambat 24 jam, satu kali per kunjungan', async () => {
  for (const tagihan of [null, 'belum_lunas']) {
    const k = await kunjunganUji(tagihan ? 'SV1' : 'SV2', { tagihan });
    const r = await kirim(k.token, { rating: 5 });
    assert.equal(r.status, 409, String(tagihan));
    assert.equal(r.body.message, 'Survei bisa diisi setelah pembayaran selesai');
  }

  const lunas = await kunjunganUji('SV3');
  assert.deepEqual([(await lihat(lunas.token)).bisa_survei, (await lihat(lunas.token)).survei_terisi], [true, false]);
  const r = await kirim(lunas.token, { rating: 4 });
  assert.equal(r.status, 201);
  assert.deepEqual(Object.keys(r.body.data).sort(), ['id', 'pesan', 'rating']);
  assert.deepEqual([r.body.data.rating, r.body.data.pesan], [4, 'Terima kasih atas penilaian Anda!']);
  const halaman = await lihat(lunas.token);
  assert.deepEqual([halaman.bisa_survei, halaman.survei_terisi], [false, true], 'HP menampilkan terima kasih, bukan formulir');

  const lagi = await kirim(lunas.token, { rating: 1 });
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Survei untuk kunjungan ini sudah diisi');

  const lewat = await kunjunganUji('SV4', { selesai: true, jamLalu: 25 });
  assert.equal((await lihat(lewat.token)).bisa_survei, false);
  const telat = await kirim(lewat.token, { rating: 3 });
  assert.equal(telat.status, 409);
  assert.equal(telat.body.message, 'Batas waktu pengisian survei sudah lewat');

  const selesai = await kunjunganUji('SV5', { selesai: true, jamLalu: 23 });
  assert.equal((await kirim(selesai.token, { rating: 5 })).status, 201, 'kunjungan selesai masih bisa survei dalam 24 jam');

  for (const salah of ['tidakada1234567890abcdef', 'pendek']) {
    const res = await kirim(salah, { rating: 5 });
    assert.equal(res.status, 404, salah);
    assert.equal(res.body.message, 'Kunjungan tidak ditemukan');
  }
});

test('validasi: rating wajib 1-5, aspek opsional 1-5, komentar maks 1000, data lain dibuang', async () => {
  const k = await kunjunganUji('SV1');
  for (const body of [
    {},
    { rating: 0 },
    { rating: 6 },
    { rating: 4.5 },
    { rating: 'lima' },
    { rating: 5, rating_rasa: 0 },
    { rating: 5, rating_waktu_tunggu: 6 },
    { rating: 5, rating_pelayanan: 2.5 },
    { rating: 5, komentar: 'a'.repeat(1001) },
  ]) {
    const r = await kirim(k.token, body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60));
    assert.equal(r.body.message, 'Input tidak valid');
  }
  assert.equal(await db('surveys').where({ dining_session_id: k.id }).first(), undefined);

  const r = await kirim(k.token, { rating: 5, rating_rasa: null, komentar: 'a'.repeat(1000), nama: 'Budi', no_hp: '081234567890' });
  assert.equal(r.status, 201, 'komentar tepat 1000 karakter boleh');
  const s = await survei(r.body.data.id);
  assert.equal(s.rating_rasa, null);
  assert.equal(JSON.stringify(s).includes('Budi') || JSON.stringify(s).includes('0812'), false, 'survei anonim');
});

test('dua HP mengirim survei bersamaan: satu tersimpan, yang lain 409', async () => {
  const k = await kunjunganUji('SV1');
  const hasil = await Promise.all([kirim(k.token, { rating: 5 }), kirim(k.token, { rating: 2 })]);
  assert.deepEqual(hasil.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await db('surveys').where({ dining_session_id: k.id }).count('* as n').first()).n, 1);
});

// ------------------------------------------------------------------ analisis AI

test('tanpa komentar tidak dianalisis; dengan komentar AI hanya menerima isi survei, hasilnya disimpan', async () => {
  const a = await kunjunganUji('SV1');
  const ra = await kirim(a.token, { rating: 5, komentar: '   ' });
  assert.equal(ra.status, 201);
  await tungguAnalisis();
  const sa = await survei(ra.body.data.id);
  assert.deepEqual(
    [sa.status_analisis, sa.komentar, sa.sentimen, sa.kategori, sa.percobaan_analisis],
    ['tanpa_komentar', null, null, null, 0],
  );
  assert.equal(ai.permintaan.length, 0, 'bintang bukan penentu sentimen: AI tidak dipanggil');

  const b = await kunjunganUji('SV2');
  const rb = await kirim(b.token, {
    rating: 4,
    rating_rasa: 5,
    rating_waktu_tunggu: 2,
    komentar: '  Bakakaknya enak, tapi nunggunya lama  ',
  });
  assert.equal(rb.status, 201);
  await tungguAnalisis();

  assert.equal(ai.permintaan.length, 1);
  const [p] = ai.permintaan;
  assert.equal(p.url, '/ai/survey/analyze');
  assert.equal(p.kunci, 'kunci-uji');
  assert.deepEqual(p.body, {
    survey_id: rb.body.data.id,
    rating: 4,
    rating_rasa: 5,
    rating_waktu_tunggu: 2,
    rating_pelayanan: null,
    komentar: 'Bakakaknya enak, tapi nunggunya lama',
  });
  const sb = await survei(rb.body.data.id);
  assert.deepEqual(
    [sb.status_analisis, sb.sentimen, sb.kategori, sb.model_analisis, sb.percobaan_analisis],
    ['selesai', 'campuran', ['rasa_makanan', 'waktu_tunggu'], 'uji-v1', 1],
  );
  assert.ok(sb.waktu_dianalisis);
});

test('AI mati atau jawabannya di luar kontrak: gagal, dicoba ulang pengecek berkala, paling banyak 3 kali', async () => {
  ai.mode = 'mati';
  const k = await kunjunganUji('SV1');
  const r = await kirim(k.token, { rating: 2, komentar: 'Nunggunya lama, harganya juga mahal' });
  assert.equal(r.status, 201, 'pelanggan tetap mendapat terima kasih walau AI mati');
  await tungguAnalisis();
  const id = r.body.data.id;
  assert.deepEqual([(await survei(id)).status_analisis, (await survei(id)).percobaan_analisis], ['gagal', 1]);

  // Percobaan 2: AI hidup tetapi sentimennya di luar daftar -> tetap gagal
  ai.mode = 'ok';
  ai.jawaban = { sentimen: 'netral', kategori: ['harga'], skor_sentimen: 0.5, model_versi: 'uji-v1' };
  assert.deepEqual(await analisisSurveiTertunda({ hanyaId: [id] }), ['gagal']);
  assert.equal((await survei(id)).percobaan_analisis, 2);

  // Percobaan 3 berhasil: kategori yang dobel disatukan
  ai.jawaban = { sentimen: 'negatif', kategori: ['waktu_tunggu', 'harga', 'harga'], skor_sentimen: 0.8, model_versi: 'uji-v2' };
  assert.deepEqual(await analisisSurveiTertunda({ hanyaId: [id] }), ['selesai']);
  const s = await survei(id);
  assert.deepEqual([s.status_analisis, s.sentimen, s.kategori, s.percobaan_analisis], ['selesai', 'negatif', ['waktu_tunggu', 'harga'], 3]);
  assert.deepEqual(await analisisSurveiTertunda({ hanyaId: [id] }), [], 'yang sudah selesai tidak dikirim lagi');
});

test('jawaban AI dengan kategori atau model_versi di luar kontrak: gagal (tidak disimpan sebagai selesai)', async () => {
  const k = await kunjunganUji('SV2');
  ai.jawaban = { sentimen: 'positif', kategori: ['parkir_luas'], skor_sentimen: 0.9, model_versi: 'uji-v2' };
  const r = await kirim(k.token, { rating: 5, komentar: 'Mantap, parkirnya luas' });
  await tungguAnalisis();
  const id = r.body.data.id;
  const awal = await survei(id);
  assert.deepEqual([awal.status_analisis, awal.sentimen, awal.kategori], ['gagal', null, null]);

  const salah = [
    { sentimen: 'positif', kategori: ['harga', 'rasa'], model_versi: 'v' }, // satu kategori lama (migration 005)
    { sentimen: 'positif', kategori: [], model_versi: 'v' },
    { sentimen: 'positif', model_versi: 'v' },
    { sentimen: 'positif', kategori: [{ x: 1 }, 'harga', null], model_versi: 'v' },
    { sentimen: 'positif', kategori: ['harga'] },
    { sentimen: 'positif', kategori: ['harga'], model_versi: { a: 1 } },
    { sentimen: 'positif', kategori: ['harga'], model_versi: '   ' },
  ];
  for (const jawaban of salah) {
    await db('surveys').where({ id }).update({ status_analisis: 'gagal', percobaan_analisis: 0 });
    ai.jawaban = jawaban;
    assert.deepEqual(await analisisSurveiTertunda({ hanyaId: [id] }), ['gagal'], JSON.stringify(jawaban));
  }
  const akhir = await survei(id);
  assert.deepEqual([akhir.status_analisis, akhir.sentimen, akhir.kategori], ['gagal', null, null]);
});

test('pengecek berkala: menunggu lebih dari 2 menit ikut dikirim, yang baru dan yang sudah 3 kali gagal tidak', async () => {
  const masukkan = async (nomor, kolom) => {
    const k = await kunjunganUji(nomor);
    const [s] = await db('surveys')
      .insert({ dining_session_id: k.id, rating: 4, komentar: 'Enak', ...kolom })
      .returning('id');
    return s.id;
  };
  const macet = await masukkan('SV1', { status_analisis: 'menunggu', percobaan_analisis: 1, created_at: db.raw("now() - interval '3 minutes'") });
  const baru = await masukkan('SV2', { status_analisis: 'menunggu' });
  const habis = await masukkan('SV3', { status_analisis: 'gagal', percobaan_analisis: 3 });
  const gagal = await masukkan('SV4', { status_analisis: 'gagal', percobaan_analisis: 1 });

  const hasil = await analisisSurveiTertunda({ hanyaId: [macet, baru, habis, gagal] });
  assert.deepEqual(hasil, ['selesai', 'selesai'], 'macet (server sempat mati) dan gagal');
  assert.deepEqual(
    ai.permintaan.map((p) => p.body.survey_id),
    [macet, gagal],
  );
  assert.equal((await survei(macet)).percobaan_analisis, 2);
  assert.deepEqual([(await survei(baru)).status_analisis, (await survei(baru)).percobaan_analisis], ['menunggu', 0]);
  assert.deepEqual([(await survei(habis)).status_analisis, (await survei(habis)).percobaan_analisis], ['gagal', 3]);
});

test('survei:baru hanya ke manager, berisi rating dan meja', async () => {
  const manager = await hubungkan('manager');
  const kasir = await hubungkan('kasir');
  const kabarKasir = [];
  kasir.on('survei:baru', (isi) => kabarKasir.push(isi));
  const kabar = new Promise((selesai) => manager.once('survei:baru', selesai));

  const k = await kunjunganUji('SV1');
  assert.equal((await kirim(k.token, { rating: 4, rating_pelayanan: 5 })).status, 201);
  assert.deepEqual(await kabar, { rating: 4, rating_rasa: null, rating_waktu_tunggu: null, rating_pelayanan: 5, meja: ['SV1'] });
  await new Promise((selesai) => setTimeout(selesai, 200));
  assert.equal(kabarKasir.length, 0);
});

// ------------------------------------------------------------------ GET /surveys

test('GET /surveys: hanya manager, tanggal WIB, filter, ringkasan, tanpa data pribadi', async () => {
  // Survei bertanggal 1999 supaya terpisah dari data lain. Jam ditulis dalam WIB (+07)
  const isi = [
    ['SV1', '1999-01-05 12:00+07', { rating: 5, rating_rasa: 5, rating_pelayanan: 4, komentar: 'Enak dan ramah', sentimen: 'positif', kategori: ['rasa_makanan', 'pelayanan'], status_analisis: 'selesai' }],
    ['SV2', '1999-01-06 19:00+07', { rating: 3, rating_waktu_tunggu: 2, komentar: 'Enak tapi lama', sentimen: 'campuran', kategori: ['rasa_makanan', 'waktu_tunggu'], status_analisis: 'selesai' }],
    ['SV3', '1999-01-07 08:00+07', { rating: 4, status_analisis: 'tanpa_komentar' }],
    ['SV4', '1999-01-07 23:30+07', { rating: 1, komentar: 'Kotor', status_analisis: 'gagal', percobaan_analisis: 3 }],
    // 8 Jan 00.30 WIB = 7 Jan 17.30 UTC: harus masuk tanggal 8 (WIB), bukan 7
    ['SV5', '1999-01-08 00:30+07', { rating: 5, komentar: 'Mantap', sentimen: 'positif', kategori: ['lainnya'], status_analisis: 'selesai' }],
  ];
  const id = {};
  const tokenKunjungan = [];
  for (const [nomor, waktu, kolom] of isi) {
    const k = await kunjunganUji(nomor, { selesai: true });
    tokenKunjungan.push(k.token);
    const [s] = await db('surveys')
      .insert({
        dining_session_id: k.id,
        created_at: waktu,
        ...(kolom.status_analisis === 'selesai' && { waktu_dianalisis: waktu, model_analisis: 'uji-v1' }),
        ...kolom,
      })
      .returning('id');
    id[nomor] = s.id;
  }
  // Meja SV1 sekarang dipakai tamu lain sebagai meja gabungan: survei lama tetap tertulis SV1
  await db('dining_sessions').insert({ table_id: meja.SV6.id, jumlah_orang: 8, token: crypto.randomBytes(24).toString('base64url') });
  await db('tables').where({ nomor: 'SV1' }).update({ gabung_dengan: meja.SV6.id, status: 'terisi' });

  const manager = sebagai('manager');
  const PERIODE = '/surveys?dari=1999-01-05&sampai=1999-01-07';
  const res = await manager(PERIODE);
  assert.equal(res.status, 200);
  const data = res.body.data;
  assert.deepEqual(data.periode, { dari: '1999-01-05', sampai: '1999-01-07' });
  assert.deepEqual(data.meta, { page: 1, limit: 20, total: 4 });
  assert.deepEqual(
    data.items.map((s) => s.id),
    [id.SV4, id.SV3, id.SV2, id.SV1],
    'terbaru dulu; 8 Jan 00.30 WIB tidak ikut',
  );
  assert.deepEqual(Object.keys(data.items[0]).sort(), [
    'id',
    'kategori',
    'komentar',
    'meja',
    'rating',
    'rating_pelayanan',
    'rating_rasa',
    'rating_waktu_tunggu',
    'sentimen',
    'status_analisis',
    'waktu',
  ]);
  assert.deepEqual(data.items.at(-1).meja, ['SV1'], 'nomor meja riwayat tidak ikut berubah karena gabung meja');
  assert.deepEqual(data.items[1].kategori, null, 'tanpa komentar: kategori kosong');
  const teks = JSON.stringify(res.body);
  assert.equal(tokenKunjungan.some((t) => teks.includes(t)), false, 'token kunjungan tidak dibuka');

  assert.deepEqual(data.ringkasan, {
    jumlah: 4,
    rata_rata_rating: 3.3,
    rata_rata_aspek: { rasa: 5, waktu_tunggu: 2, pelayanan: 4 },
    distribusi_rating: { 1: 1, 2: 0, 3: 1, 4: 1, 5: 1 },
    sentimen: { positif: 1, campuran: 1, negatif: 0, belum_dianalisis: 1, tanpa_komentar: 1 },
    kategori_teratas: [
      { kategori: 'rasa_makanan', jumlah: 2 },
      { kategori: 'pelayanan', jumlah: 1 },
      { kategori: 'waktu_tunggu', jumlah: 1 },
    ],
  });

  // Filter hanya untuk daftar; ringkasan tetap seluruh periode
  const saring = async (q) => (await manager(`${PERIODE}&${q}`)).body.data;
  const r5 = await saring('rating=5');
  assert.deepEqual([r5.items.map((s) => s.id), r5.ringkasan.jumlah], [[id.SV1], 4]);
  assert.deepEqual((await saring('sentimen=belum_dianalisis')).items.map((s) => s.id), [id.SV4]);
  assert.deepEqual((await saring('sentimen=tanpa_komentar')).items.map((s) => s.id), [id.SV3]);
  assert.deepEqual((await saring('sentimen=campuran')).items.map((s) => s.id), [id.SV2]);
  assert.deepEqual((await saring('kategori=rasa_makanan')).items.map((s) => s.id), [id.SV2, id.SV1]);
  const hal2 = await saring('limit=2&page=2');
  assert.deepEqual([hal2.items.map((s) => s.id), hal2.meta], [[id.SV2, id.SV1], { page: 2, limit: 2, total: 4 }]);
  assert.deepEqual((await manager('/surveys?dari=1999-01-08&sampai=1999-01-08')).body.data.items.map((s) => s.id), [id.SV5]);

  // Periode bawaan: 7 hari sampai hari ini (WIB)
  const bawaan = (await manager('/surveys')).body.data.periode;
  assert.equal(bawaan.sampai, hariIniWib());
  assert.equal((Date.parse(bawaan.sampai) - Date.parse(bawaan.dari)) / 86_400_000, 6);

  for (const q of ['dari=1999-02-30', 'dari=1999-01-08&sampai=1999-01-05', 'sentimen=netral', 'kategori=rasa', 'rating=6', 'dari=1998-01-01&sampai=1999-01-07']) {
    assert.equal((await manager(`/surveys?${q}`)).status, 400, q);
  }
  assert.equal((await sebagai('kasir')('/surveys')).status, 403);
  assert.equal((await request(app).get('/api/v1/surveys')).status, 401);
});

// ------------------------------------------------------------------ GET /surveys/summary

test('ringkasan survei AI: isi survei periode dikirim ke AI; AI mati -> cadangan komentar bintang terendah', async () => {
  const isi = [
    ['SV1', '1999-02-01 10:00+07', { rating: 2, komentar: 'Lama sekali', sentimen: 'negatif', kategori: ['waktu_tunggu'], status_analisis: 'selesai' }],
    ['SV2', '1999-02-02 10:00+07', { rating: 5, komentar: 'Enak', sentimen: 'positif', kategori: ['rasa_makanan'], status_analisis: 'selesai' }],
    ['SV3', '1999-02-03 10:00+07', { rating: 1, status_analisis: 'tanpa_komentar' }],
    ['SV4', '1999-02-03 12:00+07', { rating: 3, komentar: 'Biasa saja', status_analisis: 'menunggu' }],
  ];
  const tokenKunjungan = [];
  for (const [nomor, waktu, kolom] of isi) {
    const k = await kunjunganUji(nomor, { selesai: true });
    tokenKunjungan.push(k.token);
    await db('surveys').insert({
      dining_session_id: k.id,
      created_at: waktu,
      ...(kolom.status_analisis === 'selesai' && { waktu_dianalisis: waktu }),
      ...kolom,
    });
  }
  const manager = sebagai('manager');
  const ALAMAT = '/surveys/summary?dari=1999-02-01&sampai=1999-02-07';
  const periode = { dari: '1999-02-01', sampai: '1999-02-07' };

  ai.jawaban = { ringkasan: '  Pelanggan puas dengan rasa.  ', poin_positif: ['Rasa dipuji', '', 5], poin_perbaikan: ['Waktu tunggu'], model_versi: 'templat' };
  const res = await manager(ALAMAT);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, {
    sumber: 'ai',
    periode,
    statistik: { jumlah: 4, rata_rata_rating: 2.8 },
    ringkasan: 'Pelanggan puas dengan rasa.',
    poin_positif: ['Rasa dipuji'],
    poin_perbaikan: ['Waktu tunggu'],
  });
  const [p] = ai.permintaan;
  assert.deepEqual([p.url, p.kunci, p.body.dari, p.body.sampai, p.body.survei.length], ['/ai/survey/summary', 'kunci-uji', '1999-02-01', '1999-02-07', 4]);
  assert.deepEqual(Object.keys(p.body.survei[0]).sort(), [
    'kategori',
    'komentar',
    'rating',
    'rating_pelayanan',
    'rating_rasa',
    'rating_waktu_tunggu',
    'sentimen',
    'waktu',
  ]);
  assert.deepEqual([p.body.survei[0].komentar, p.body.survei[0].sentimen], ['Biasa saja', null], 'terbaru dulu');
  assert.equal(tokenKunjungan.some((t) => JSON.stringify(p.body).includes(t)), false, 'tanpa token kunjungan');

  ai.mode = 'mati';
  const cadangan = (await manager(ALAMAT)).body.data;
  assert.deepEqual([cadangan.sumber, cadangan.ringkasan, cadangan.poin_positif, cadangan.statistik.jumlah], ['cadangan', null, [], 4]);
  assert.deepEqual(
    cadangan.komentar_terendah.map((k) => [k.rating, k.komentar]),
    [
      [2, 'Lama sekali'],
      [3, 'Biasa saja'],
      [5, 'Enak'],
    ],
    'bintang terendah dulu, survei tanpa komentar tidak ikut',
  );

  ai.mode = 'ok';
  ai.permintaan = [];
  const kosong = (await manager('/surveys/summary?dari=1999-03-01&sampai=1999-03-07')).body.data;
  assert.deepEqual(kosong, {
    sumber: 'cadangan',
    periode: { dari: '1999-03-01', sampai: '1999-03-07' },
    statistik: { jumlah: 0, rata_rata_rating: null },
    ringkasan: null,
    poin_positif: [],
    poin_perbaikan: [],
    komentar_terendah: [],
  });
  assert.equal(ai.permintaan.length, 0, 'tanpa survei, AI tidak dipanggil');

  assert.equal((await manager('/surveys/summary?dari=1999-02-08&sampai=1999-02-01')).status, 400);
  assert.equal((await sebagai('kasir')('/surveys/summary')).status, 403);
});
