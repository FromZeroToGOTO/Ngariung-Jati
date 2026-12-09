/**
 * Tes waiting list sisi pelanggan (kontrak API kelompok C):
 *   POST /public/queue, GET /public/queue/:token, PATCH /public/queue/:token/cancel
 *
 * Syarat "selesai" fitur waiting list yang diuji di sini:
 *   - nomor HP divalidasi dan dirapikan ke 62...
 *   - satu nomor HP tidak bisa punya dua antrean aktif
 *   - posisi dan estimasi ikut berubah tanpa refresh (event real-time antrean:status)
 *   - estimasi dari model AI; kalau AI rusak/mati memakai hitungan cadangan
 *   - batas 429 per nomor HP (+ 50 per IP), supaya pelanggan satu Wi-Fi tidak saling menolak
 *   - kabar antrean:berubah berisi posisi; antrean hari sebelumnya ditutup pengecek berkala
 *
 * Layanan AI diganti server tiruan kecil di tes ini. Data uji memakai nomor HP 62899900... dan
 * dihapus di akhir. Pengaturan asli disimpan lalu dikembalikan, jadi data laptopmu tidak berubah.
 * Posisi diuji secara RELATIF (antrean kedua = pertama + 1), supaya tetap benar walau di database
 * laptopmu sudah ada antrean lain hari ini.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

// ----- Layanan AI tiruan (harus jalan sebelum modul aplikasi dimuat, karena env dibaca saat import) -----
const ai = { mode: 'ok', permintaanTerakhir: null, jumlahPanggilan: 0 };
const serverAi = http.createServer((req, res) => {
  let isi = '';
  req.on('data', (potongan) => {
    isi += potongan;
  });
  req.on('end', () => {
    ai.jumlahPanggilan += 1;
    ai.permintaanTerakhir = { url: req.url, kunci: req.headers['x-api-key'], body: JSON.parse(isi || '{}') };
    if (ai.mode === 'mati') {
      res.writeHead(500).end();
      return;
    }
    const jawaban =
      ai.mode === 'rusak'
        ? { estimasi_menit: 50, estimasi_min: 60, estimasi_max: 40, model_versi: 'dummy' } // min > max
        : { estimasi_menit: 30, estimasi_min: 25, estimasi_max: 45, model_versi: 'dummy' };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(jawaban));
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
const { PENGATURAN } = await import('../src/db/seeds/02_settings.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { tutupAntreanHariSebelumnya } = await import('../src/services/antrean.service.js');
const { resetEstimasi, hitungCadangan } = await import('../src/services/estimasi-tunggu.service.js');

const app = createApp();
let simpananPengaturan = [];
let server;
let realtime;
let alamat;
let tiketPenerima;
const semuaSoket = [];

const PREFIX_HP = '62899900';
let urutHp = 0;
/** Nomor HP uji baru setiap dipanggil, contoh 0899900000001 -> tersimpan 62899900000001 */
const hpBaru = () => {
  urutHp += 1;
  return `0899900${String(urutHp).padStart(6, '0')}`;
};

const hapusDataUji = async () => {
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('users').where('username', 'like', 'wl\\_%').del();
};

/** Pengaturan awal + jam buka 00:00–23:59 supaya tes bisa jalan kapan pun */
const isiPengaturan = async (ubahan = {}) => {
  await db('settings').del();
  await db('settings').insert(
    PENGATURAN.map((p) => ({ ...p, nilai: JSON.stringify(ubahan[p.kunci] ?? p.nilai) })),
  );
};

before(async () => {
  await hapusDataUji();
  simpananPengaturan = await db('settings').select('*');

  const [penerima] = await db('users')
    .insert({ nama: 'WL Penerima', username: 'wl_penerima', password_hash: 'x', peran: 'penerima_tamu' })
    .returning('id');
  tiketPenerima = jwt.sign({ peran: 'penerima_tamu', mfa: true }, env.jwtSecret, { subject: String(penerima.id), expiresIn: '1h' });

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await isiPengaturan({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '23:59' });
  resetBatasPermintaan();
  resetEstimasi();
  ai.mode = 'ok';
  ai.permintaanTerakhir = null;
  ai.jumlahPanggilan = 0;
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await new Promise((selesai) => serverAi.close(() => selesai()));
  await db('settings').del();
  if (simpananPengaturan.length > 0) {
    await db('settings').insert(simpananPengaturan.map((b) => ({ ...b, nilai: JSON.stringify(b.nilai) })));
  }
  await hapusDataUji();
  await db.destroy();
});

const daftar = (body) => request(app).post('/api/v1/public/queue').send(body);
const lihat = (token) => request(app).get(`/api/v1/public/queue/${token}`);
const batal = (token) => request(app).patch(`/api/v1/public/queue/${token}/cancel`);
const daftarBaru = (ubahan = {}) => daftar({ nama: 'Uji Antrean', no_hp: hpBaru(), jumlah_orang: 4, ...ubahan });

/** Sambung seperti HP, menunggu sampai tersambung */
const hp = (auth) =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(socket);
    socket.once('connect', () => selesai(socket));
    socket.once('connect_error', gagal);
  });

/** Tunggu satu event yang memenuhi syarat (gagal kalau lewat batas waktu) */
const tungguEvent = (socket, nama, syarat = () => true, batasMs = 3000) =>
  new Promise((selesai, gagal) => {
    const pewaktu = setTimeout(() => {
      socket.off(nama, cek);
      gagal(new Error(`event ${nama} tidak datang`));
    }, batasMs);
    function cek(isi) {
      if (!syarat(isi)) return;
      clearTimeout(pewaktu);
      socket.off(nama, cek);
      selesai(isi);
    }
    socket.on(nama, cek);
  });

// ===== Daftar =====

test('daftar: 201, nomor A..., HP dirapikan ke 62..., estimasi dari AI disimpan', async () => {
  const res = await daftar({ nama: '  Budi  ', no_hp: '0899-9000-0001', jumlah_orang: 5 });

  assert.equal(res.status, 201);
  const data = res.body.data;
  assert.match(data.nomor, /^A\d{3,}$/);
  assert.equal(data.nama, 'Budi');
  assert.equal(data.jumlah_orang, 5);
  assert.equal(data.status, 'menunggu');
  assert.ok(Number.isInteger(data.posisi) && data.posisi >= 1);
  assert.equal(data.estimasi_min, 25);
  assert.equal(data.estimasi_max, 45);
  assert.ok(data.token.length >= 16);
  assert.equal(data.link_status, `/antrean/${data.token}`);

  const baris = await db('queue_entries').where({ token: data.token }).first();
  assert.equal(baris.no_hp, '6289990000001');
  assert.equal(baris.sumber, 'walk_in');
  assert.equal(baris.didaftarkan_oleh, null);
  assert.deepEqual([baris.estimasi_menit, baris.estimasi_min, baris.estimasi_max], [30, 25, 45]);
});

test('daftar: data ke layanan AI sesuai kontrak dan TANPA nama/nomor HP', async () => {
  await daftar({ nama: 'Rahasia Sekali', no_hp: hpBaru(), jumlah_orang: 3 });

  const { url, kunci, body } = ai.permintaanTerakhir;
  assert.equal(url, '/ai/wait-time');
  assert.equal(kunci, 'kunci-uji');
  assert.deepEqual(
    Object.keys(body).sort(),
    ['grup_di_depan', 'jumlah_orang', 'meja', 'orang_di_depan', 'rata_rata_lama_duduk_menit', 'waktu'],
  );
  assert.equal(body.jumlah_orang, 3);
  assert.deepEqual(Object.keys(body.meja).sort(), ['kosong', 'kosong_per_kapasitas', 'total']);
  const teks = JSON.stringify(body);
  assert.ok(!teks.includes('Rahasia') && !teks.includes(PREFIX_HP));
});

test('validasi: nama, nomor HP, dan jumlah orang salah -> 400 per field', async () => {
  const res = await daftar({ nama: ' ', no_hp: '12345', jumlah_orang: 31 });

  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Input tidak valid');
  const field = Object.fromEntries(res.body.errors.map((e) => [e.field, e.message]));
  assert.ok(field.nama);
  assert.equal(field.no_hp, 'no_hp tidak valid, contoh 081234567890');
  assert.equal(field.jumlah_orang, 'jumlah_orang maksimal 30');
});

test('validasi: berbagai format nomor HP yang sah diterima, bukan nomor HP ditolak', async () => {
  for (const [masukan, tersimpan] of [
    ['+62 899 9001 2345', '6289990012345'],
    ['62899.9001.2346', '6289990012346'],
    ['(0899) 9001-2347', '6289990012347'],
  ]) {
    const res = await daftarBaru({ no_hp: masukan });
    assert.equal(res.status, 201, masukan);
    const baris = await db('queue_entries').where({ token: res.body.data.token }).first('no_hp');
    assert.equal(baris.no_hp, tersimpan);
  }
  resetBatasPermintaan();
  // Telepon rumah (021...), terlalu pendek, terlalu panjang, huruf
  for (const salah of ['0215551234', '08123', '08999000000000000', 'nomor saya']) {
    const res = await daftarBaru({ no_hp: salah });
    assert.equal(res.status, 400, salah);
  }
});

test('satu nomor HP tidak bisa daftar dua kali (format berbeda tetap terdeteksi)', async () => {
  const pertama = await daftar({ nama: 'Sinta', no_hp: '0899 9000 0100', jumlah_orang: 2 });
  assert.equal(pertama.status, 201);

  const kedua = await daftar({ nama: 'Sinta Lagi', no_hp: '+6289990000100', jumlah_orang: 2 });
  assert.equal(kedua.status, 409);
  assert.equal(kedua.body.message, `Nomor ini masih punya antrean aktif (${pertama.body.data.nomor})`);
});

test('pendaftaran bersamaan dengan nomor HP sama: hanya satu yang berhasil, nomor antrean tidak kembar', async () => {
  const no = hpBaru();
  const hasil = await Promise.all(
    Array.from({ length: 4 }, () => daftar({ nama: 'Serentak', no_hp: no, jumlah_orang: 2 })),
  );
  assert.deepEqual(hasil.map((r) => r.status).sort(), [201, 409, 409, 409]);

  resetBatasPermintaan();
  const lain = await Promise.all([daftarBaru(), daftarBaru(), daftarBaru()]);
  const nomor = lain.map((r) => r.body.data.nomor);
  assert.equal(new Set(nomor).size, 3);
});

test('setelah batal, nomor HP yang sama boleh daftar lagi', async () => {
  const no = hpBaru();
  const pertama = await daftar({ nama: 'Wulan', no_hp: no, jumlah_orang: 3 });
  assert.equal((await batal(pertama.body.data.token)).status, 200);

  const lagi = await daftar({ nama: 'Wulan', no_hp: no, jumlah_orang: 3 });
  assert.equal(lagi.status, 201);
  assert.notEqual(lagi.body.data.nomor, pertama.body.data.nomor);
});

test('restoran tutup -> 409 dengan jam buka', async () => {
  const jam = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hourCycle: 'h23' })
    .format(new Date());
  // Pilih jam buka yang pasti tidak mencakup jam sekarang
  const [buka, tutup] = Number(jam) < 12 ? ['13:00', '20:00'] : ['01:00', '08:00'];
  await isiPengaturan({ 'restoran.jam_buka': buka, 'restoran.jam_tutup': tutup });

  const res = await daftarBaru();
  assert.equal(res.status, 409);
  assert.equal(res.body.message, `Restoran sedang tutup, buka pukul ${buka}`);
});

test('batas 5 percobaan / 10 menit per NOMOR HP -> 429 + Retry-After; input salah tidak dihitung', async () => {
  for (let i = 0; i < 3; i += 1) assert.equal((await daftarBaru({ no_hp: 'salah' })).status, 400);
  const no = hpBaru();
  const status = [];
  for (let i = 0; i < 5; i += 1) status.push((await daftarBaru({ no_hp: no })).status);
  assert.deepEqual(status, [201, 409, 409, 409, 409], 'nomor yang sama: sekali berhasil, sisanya sudah antre');

  const res = await daftarBaru({ no_hp: no });
  assert.equal(res.status, 429);
  assert.equal(res.body.message, 'Terlalu banyak percobaan, coba lagi nanti');
  assert.ok(Number(res.headers['retry-after']) > 0);
  // Format lain dari nomor yang sama tetap terhitung (dibaca setelah dirapikan menjadi 62...)
  assert.equal((await daftarBaru({ no_hp: `+62${no.slice(1)}` })).status, 429);
});

test('satu Wi-Fi restoran (IP sama): pelanggan ke-6 dan seterusnya tetap bisa daftar; batas 50 per IP', async () => {
  // Dulu pelanggan ke-6 dari IP yang sama ditolak 429 (review 27 Nov)
  for (let i = 0; i < 50; i += 1) assert.equal((await daftarBaru()).status, 201, `pelanggan ke-${i + 1}`);
  const ke51 = await daftarBaru();
  assert.equal(ke51.status, 429, 'pengaman: lebih dari 50 nomor dari satu IP dalam 10 menit');
});

// ===== Lihat status =====

test('lihat status: posisi relatif benar, HP disamarkan, link WA outlet', async () => {
  const a = (await daftarBaru({ nama: 'Antrean A' })).body.data;
  const b = (await daftarBaru({ nama: 'Antrean B' })).body.data;

  const resA = await lihat(a.token);
  const resB = await lihat(b.token);
  assert.equal(resA.status, 200);
  assert.equal(resB.body.data.posisi, resA.body.data.posisi + 1);
  assert.equal(resB.body.data.antrean_di_depan, resB.body.data.posisi - 1);

  const data = resA.body.data;
  assert.equal(data.nomor, a.nomor);
  assert.match(data.no_hp, /^62899\*\*\*\*\d{4}$/);
  assert.equal(data.batas_datang, null);
  assert.equal(
    data.link_wa_outlet,
    `https://wa.me/628138935935?text=Halo%2C%20saya%20antrean%20${a.nomor}`,
  );
  assert.ok(!('token' in data));
});

test('lihat status: token salah atau bentuk aneh -> 404', async () => {
  for (const token of ['tokenyangtidakadasamasekali123', 'pendek', "x'%20OR%201=1"]) {
    const res = await lihat(token);
    assert.equal(res.status, 404, token);
    assert.equal(res.body.message, 'Antrean tidak ditemukan');
  }
});

// ===== Batal =====

test('batal: 200, status batal + waktu_selesai; batal lagi -> 409; posisi di belakangnya maju', async () => {
  const a = (await daftarBaru()).body.data;
  const b = (await daftarBaru()).body.data;
  const posisiSebelum = (await lihat(b.token)).body.data.posisi;

  const res = await batal(a.token);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { nomor: a.nomor, status: 'batal' });
  const baris = await db('queue_entries').where({ token: a.token }).first();
  assert.equal(baris.status, 'batal');
  assert.ok(baris.waktu_selesai);

  const lagi = await batal(a.token);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Antrean ini sudah tidak aktif');

  const sesudah = (await lihat(b.token)).body.data;
  assert.equal(sesudah.posisi, posisiSebelum - 1);
  assert.equal((await lihat(a.token)).body.data.posisi, null);
});

// ===== Estimasi: cadangan =====

test('AI menjawab tidak sesuai kontrak atau mati -> tetap 201 dengan hitungan cadangan', async () => {
  for (const mode of ['rusak', 'mati']) {
    resetEstimasi();
    ai.mode = mode;
    const res = await daftarBaru({ jumlah_orang: 6 });
    assert.equal(res.status, 201, mode);
    const { estimasi_min: min, estimasi_max: max } = res.body.data;
    assert.ok(Number.isInteger(min) && Number.isInteger(max) && min <= max, mode);
    assert.notDeepEqual([min, max], [60, 40]); // jawaban AI yang rusak tidak dipakai
    assert.ok(ai.jumlahPanggilan > 0, `${mode}: layanan AI tetap dicoba dulu`);
  }
});

test('hitungan cadangan: 120 kursi / 60 menit = 2 kursi per menit', () => {
  const keadaan = {
    meja: { total: 27, kosong: 0, kosong_per_kapasitas: { 4: 0, 6: 0 } },
    totalKursi: 120,
    rataLamaDudukMenit: 60,
  };
  // (10 orang di depan + 4) / 2 = 7 menit
  assert.deepEqual(hitungCadangan({ keadaan, grupDiDepan: 3, orangDiDepan: 10, jumlahOrang: 4 }), {
    estimasi_menit: 7,
    estimasi_min: 6,
    estimasi_max: 14,
  });
  // Tidak ada yang di depan dan ada meja kosong yang muat -> hampir tidak menunggu
  const adaMeja = { ...keadaan, meja: { total: 27, kosong: 1, kosong_per_kapasitas: { 4: 0, 6: 1 } } };
  assert.deepEqual(hitungCadangan({ keadaan: adaMeja, grupDiDepan: 0, orangDiDepan: 0, jumlahOrang: 5 }), {
    estimasi_menit: 0,
    estimasi_min: 0,
    estimasi_max: 5,
  });
  // Meja kosong ada tapi tidak muat (7 orang, meja 6) -> tetap menunggu minimal 5 menit
  assert.equal(
    hitungCadangan({ keadaan: adaMeja, grupDiDepan: 0, orangDiDepan: 0, jumlahOrang: 7 }).estimasi_menit,
    5,
  );
});

// ===== Real-time: posisi berubah tanpa refresh =====

test('real-time: pelanggan menerima posisi baru saat antrean di depannya batal; penerima tamu diberi kabar', async () => {
  const a = (await daftarBaru()).body.data;
  const b = (await daftarBaru()).body.data;
  const posisiB = (await lihat(b.token)).body.data.posisi;

  const pelanggan = await hp({});
  const jawab = await new Promise((selesai) => pelanggan.emit('join', { tipe: 'antrean', token: b.token }, selesai));
  assert.deepEqual(jawab, { ok: true });
  const penerima = await hp({ token: tiketPenerima });

  const kabarPelanggan = tungguEvent(pelanggan, 'antrean:status', (isi) => isi.posisi === posisiB - 1);
  const kabarPenerima = tungguEvent(penerima, 'antrean:berubah', (isi) => isi.aksi === 'batal');
  assert.equal((await batal(a.token)).status, 200);

  const status = await kabarPelanggan;
  assert.deepEqual(Object.keys(status).sort(), [
    'antrean_di_depan',
    'batas_datang',
    'estimasi_max',
    'estimasi_min',
    'posisi',
    'status',
  ]);
  assert.equal(status.status, 'menunggu');
  assert.equal(status.antrean_di_depan, posisiB - 2);
  assert.ok(Number.isInteger(status.estimasi_min));

  const berubah = await kabarPenerima;
  assert.equal(berubah.antrean.nomor, a.nomor);
  assert.equal(berubah.antrean.status, 'batal');
  assert.equal(berubah.antrean.posisi, null, 'yang batal tidak punya posisi');
  assert.ok(!('token' in berubah.antrean), 'token pelanggan tidak boleh sampai ke layar staf');
  // Posisi terbaru semua yang menunggu ikut dikirim: B maju satu
  const idB = (await db('queue_entries').where({ token: b.token }).first('id')).id;
  assert.equal(berubah.urutan.find((u) => u.id === idB).posisi, posisiB - 1);
});

test('real-time: antrean baru dikabarkan ke penerima tamu DENGAN posisinya (dulu selalu null)', async () => {
  await daftarBaru();
  const penerima = await hp({ token: tiketPenerima });
  const kabar = tungguEvent(penerima, 'antrean:berubah', (isi) => isi.aksi === 'daftar');
  const baru = (await daftarBaru()).body.data;
  const isi = await kabar;
  const posisi = (await lihat(baru.token)).body.data.posisi;
  assert.equal(isi.antrean.nomor, baru.nomor);
  assert.ok(Number.isInteger(isi.antrean.posisi) && isi.antrean.posisi >= 2);
  assert.equal(isi.antrean.posisi, posisi);
  assert.deepEqual(
    isi.urutan.map((u) => u.posisi),
    isi.urutan.map((_, i) => i + 1),
    'urutan berisi posisi 1, 2, 3, ... untuk semua yang menunggu',
  );
});

// ===== Pengecek berkala: antrean hari sebelumnya =====

test('antrean kemarin yang masih aktif ditutup; nomornya bisa daftar lagi hari ini; antrean hari ini tetap', async () => {
  const kemarin = db.raw("(now() AT TIME ZONE 'Asia/Jakarta')::date - 1");
  const lama = async (status, ubahan = {}) => {
    const no = hpBaru();
    const [e] = await db('queue_entries')
      .insert({
        tanggal: kemarin,
        nomor: 9000 + urutHp,
        nama: 'Tamu Kemarin',
        no_hp: `62${no.slice(1)}`,
        jumlah_orang: 4,
        token: `kemarin${urutHp}${'x'.repeat(20)}`,
        status,
        ...ubahan,
      })
      .returning(['id', 'no_hp']);
    return { ...e, noAsli: no };
  };
  const menunggu = await lama('menunggu');
  const dipanggil = await lama('dipanggil', { waktu_dipanggil: db.raw("now() - interval '1 day'") });
  const sebagian = await lama('hadir_sebagian', {
    waktu_dipanggil: db.raw("now() - interval '1 day'"),
    waktu_duduk: db.raw("now() - interval '1 day'"),
    jumlah_hadir: 2,
  });
  const hariIni = (await daftarBaru()).body.data;

  // Sebelum ditutup: nomor yang kemarin tidak datang ditolak daftar hari ini
  assert.equal((await daftarBaru({ no_hp: menunggu.noAsli })).status, 409);

  const ditutup = await tutupAntreanHariSebelumnya();
  const status = async (id) => db('queue_entries').where({ id }).first('status', 'waktu_selesai', 'jumlah_hadir');
  assert.deepEqual(
    [menunggu, dipanggil, sebagian].map((e) => ditutup.find((d) => d.id === e.id)?.status),
    ['batal', 'dilewati', 'duduk'],
  );
  assert.ok((await status(menunggu.id)).waktu_selesai);
  assert.ok((await status(dipanggil.id)).waktu_selesai);
  assert.equal((await status(sebagian.id)).jumlah_hadir, 2, 'catatan jumlah yang hadir dibiarkan');
  assert.equal((await db('queue_entries').where({ token: hariIni.token }).first()).status, 'menunggu', 'hari ini tidak disentuh');

  assert.equal((await daftarBaru({ no_hp: menunggu.noAsli })).status, 201, 'hari ini boleh daftar lagi');
  assert.deepEqual(await tutupAntreanHariSebelumnya(), [], 'dijalankan lagi tidak mengubah apa-apa');
});

test('real-time: pelanggan yang membatalkan sendiri menerima status batal', async () => {
  const a = (await daftarBaru()).body.data;
  const pelanggan = await hp({});
  await new Promise((selesai) => pelanggan.emit('join', { tipe: 'antrean', token: a.token }, selesai));

  const kabar = tungguEvent(pelanggan, 'antrean:status', (isi) => isi.status === 'batal');
  await batal(a.token);
  const status = await kabar;
  assert.equal(status.posisi, null);
  assert.equal(status.estimasi_min, null);
});
