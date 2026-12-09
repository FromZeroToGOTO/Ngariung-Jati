/**
 * Tes analitik (kontrak API kelompok K): POST /analytics/upload, GET /analytics/uploads, GET /analytics/uploads/:id.
 *
 * Yang diuji:
 *   - hanya manager (401 tanpa login, 403 peran lain)
 *   - CSV ala Excel: titik koma, BOM, urutan kolom bebas, kolom tambahan, huruf besar-kecil, baris kosong
 *   - penolakan per baris + nomor baris, baris ganda ditolak semua
 *   - tanggal yang ada baris salahnya dilewati (data lama tetap), upload ulang mengganti tanpa menggandakan
 *   - menu tidak dikenal tetap disimpan + peringatan
 *   - kesalahan tingkat berkas: kolom hilang, CSV rusak, bukan .csv, > 5 MB, kosong, bukan form upload
 *   - dua upload bersamaan untuk tanggal yang sama tidak menggandakan data
 *   - lihat data: daftar terbaru dulu, angka hidup (berkurang saat tanggal diganti), rincian per tanggal + total
 *
 * Data uji: menu "Uji AN ...", akun an_*, tanggal di ujung batas 24 bulan (dekat 2 tahun lalu),
 * semuanya dihapus di akhir. Data analitik lain di database laptopmu tidak diubah.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { hariIniWib } = await import('../src/utils/tanggal.js');

const app = createApp();
const PERAN = ['kasir', 'manager'];
const tiket = {};
const URL = '/api/v1/analytics/upload';
const JUDUL = 'tanggal,nama_menu,nama_varian,jumlah,harga_satuan';

// Tanggal uji: 2 tahun lalu + n hari (masih di dalam batas 24 bulan)
const geser = (tanggal, hari) => new Date(Date.parse(`${tanggal}T00:00:00Z`) + hari * 86400000).toISOString().slice(0, 10);
const duaTahunLalu = (() => {
  const w = new Date(`${hariIniWib()}T00:00:00Z`);
  w.setUTCFullYear(w.getUTCFullYear() - 2);
  return w.toISOString().slice(0, 10);
})();
const T = [1, 2, 3, 4, 5].map((n) => geser(duaTahunLalu, n));

const hapusAnalitikUji = async () => {
  const idAkun = db('users').where('username', 'like', 'an\\_%').select('id');
  const idImpor = db('analytics_imports').whereIn('diunggah_oleh', idAkun).select('id');
  await db('analytics_rows').whereIn('import_id', idImpor).del();
  await db('analytics_imports').whereIn('diunggah_oleh', idAkun).del();
};

const hapusDataUji = async () => {
  await hapusAnalitikUji();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji AN%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji AN%').del();
  await db('users').where('username', 'like', 'an\\_%').del();
};

before(async () => {
  await hapusDataUji();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `AN ${peran}`, username: `an_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) {
    tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });
  }
  const menu = [
    { nama: 'Uji AN Nasi', varian: [{ nama: 'Reguler', harga: 5000 }] },
    { nama: 'Uji AN Bakakak', varian: [{ nama: 'Sedang', harga: 120000 }, { nama: 'Besar', harga: 125000 }] },
  ];
  for (const m of menu) {
    const [baris] = await db('menu_items').insert({ nama: m.nama, kategori: 'makanan', kelas_masak: 'normal' }).returning('id');
    await db('menu_variants').insert(m.varian.map((v) => ({ menu_item_id: baris.id, ...v })));
  }
});

beforeEach(hapusAnalitikUji);

after(async () => {
  await hapusDataUji();
  await db.destroy();
});

const unggah = (isi, { peran = 'manager', nama = 'penjualan.csv', field = 'berkas' } = {}) => {
  const r = request(app).post(URL);
  if (peran) r.set('Authorization', `Bearer ${tiket[peran]}`);
  return r.attach(field, Buffer.isBuffer(isi) ? isi : Buffer.from(isi), nama);
};

const csv = (...baris) => [JUDUL, ...baris].join('\n');

/** Isi analytics_rows untuk tanggal uji, urut tanggal + menu + varian */
const barisTersimpan = () =>
  db('analytics_rows')
    .whereRaw('tanggal = ANY(?::date[])', [T])
    .select(db.raw("to_char(tanggal, 'YYYY-MM-DD') as tanggal"), 'nama_menu', 'nama_varian', 'menu_variant_id', 'jumlah', 'harga_satuan')
    .orderBy(['tanggal', 'nama_menu', 'nama_varian']);

test('hak akses: tanpa login 401, kasir 403', async () => {
  const isi = csv(`${T[0]},Uji AN Nasi,Reguler,1,5000`);
  assert.equal((await unggah(isi, { peran: null })).status, 401);
  assert.equal((await unggah(isi, { peran: 'kasir' })).status, 403);
  assert.equal((await barisTersimpan()).length, 0);
});

test('CSV ala Excel: titik koma, BOM, kolom diacak + tambahan, huruf besar-kecil, varian kosong, menu tak dikenal', async () => {
  const isi = [
    '\uFEFFJumlah;HARGA_SATUAN;Nama_Menu;keterangan;nama_varian;tanggal',
    `12;5000;  uji an   NASI ;catatan;;${T[0]}`,
    `7;120000;Uji AN Bakakak;;sedang;${T[0]}`,
    '',
    ';;;;;',
    `3;18000;Kopi Lama;;;${T[1]}`,
    `2;20000;Kopi Lama;;Besar;${T[1]}`,
  ].join('\r\n');
  const res = await unggah(isi, { nama: 'C:\\Users\\manager\\januari.csv' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const d = res.body.data;
  assert.equal(d.berkas, 'januari.csv');
  assert.equal(d.baris_diterima, 4);
  assert.equal(d.baris_ditolak, 0);
  assert.deepEqual(d.tanggal_diterima, [T[0], T[1]]);
  assert.deepEqual(d.tanggal_diganti, []);
  assert.deepEqual(d.tanggal_dilewati, []);
  assert.deepEqual(d.peringatan, ['Menu "Kopi Lama" tidak ada di daftar menu sekarang, tetap disimpan (2 baris)']);

  const simpan = await barisTersimpan();
  assert.deepEqual(
    simpan.map((r) => [r.tanggal, r.nama_menu, r.nama_varian, r.jumlah, r.harga_satuan, r.menu_variant_id !== null]),
    [
      [T[0], 'Uji AN Bakakak', 'Sedang', 7, 120000, true],
      [T[0], 'Uji AN Nasi', 'Reguler', 12, 5000, true],
      [T[1], 'Kopi Lama', 'Besar', 2, 20000, false],
      [T[1], 'Kopi Lama', 'Reguler', 3, 18000, false],
    ],
  );
  const impor = await db('analytics_imports').where({ id: d.id }).first();
  assert.equal(impor.baris_diterima, 4);
});

test('penolakan per baris: pesan jelas, nomor baris benar, baris ganda ditolak semua', async () => {
  const besok = geser(hariIniWib(), 1);
  const terlaluLama = geser(duaTahunLalu, -1);
  const isi = csv(
    `${T[0]},Uji AN Nasi,Reguler,1,5000`, // 1 benar
    '2026-02-30,Uji AN Nasi,Reguler,1,5000', // 2
    `${besok},Uji AN Nasi,Reguler,1,5000`, // 3
    `${terlaluLama},Uji AN Nasi,Reguler,1,5000`, // 4
    `${T[1]},Uji AN Nasi,Jumbo,1,5000`, // 5
    `${T[1]},Uji AN Bakakak,,1,120000`, // 6
    `${T[1]},Uji AN Nasi,Reguler,0,5000`, // 7
    '', // baris kosong tetap dihitung, supaya nomor sama dengan Excel
    `${T[2]},Uji AN Nasi,Reguler,1.5,5000`, // 9
    `${T[2]},Uji AN Bakakak,Besar,1,15.000`, // 10
    `${T[3]},Uji AN Nasi,Reguler,1,5000`, // 11 ganda
    `${T[3]},uji an nasi,REGULER,2,6000`, // 12 ganda
    `${T[4]},,Reguler,1,5000`, // 13
  );
  const res = await unggah(isi);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const d = res.body.data;
  assert.deepEqual(
    d.kesalahan.map((k) => k.baris),
    [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13],
  );
  const pesan = Object.fromEntries(d.kesalahan.map((k) => [k.baris, k.pesan]));
  assert.match(pesan[2], /Tanggal tidak valid/);
  assert.equal(pesan[3], 'Tanggal belum terjadi');
  assert.match(pesan[4], /Tanggal terlalu lama/);
  assert.equal(pesan[5], 'Varian "Jumbo" tidak ada untuk menu Uji AN Nasi');
  assert.equal(pesan[6], 'Varian wajib diisi untuk menu Uji AN Bakakak (pilihan: Sedang, Besar)');
  assert.match(pesan[7], /Jumlah harus bilangan bulat 1 sampai 10000/);
  assert.match(pesan[9], /Jumlah harus/);
  assert.match(pesan[10], /Harga satuan harus bilangan bulat 1 sampai 1000000/);
  assert.equal(pesan[11], `Data ganda untuk tanggal ${T[3]}, menu Uji AN Nasi, varian Reguler (baris 11, 12)`);
  assert.equal(pesan[13], 'Nama menu wajib diisi');

  assert.equal(d.baris_diterima, 1);
  assert.equal(d.baris_ditolak, 11);
  assert.equal(d.kesalahan_total, 11);
  assert.deepEqual(d.tanggal_diterima, [T[0]]);
  assert.deepEqual(d.tanggal_dilewati, [T[1], T[2], T[3], T[4]]);
  assert.deepEqual((await barisTersimpan()).map((r) => r.tanggal), [T[0]]);
});

test('batas angka: jumlah 1..10000 dan harga 1..1000000', async () => {
  const res = await unggah(
    csv(
      `${T[0]},Uji AN Nasi,Reguler,10000,1000000`,
      `${T[1]},Uji AN Nasi,Reguler,10001,5000`,
      `${T[2]},Uji AN Nasi,Reguler,1,1000001`,
      `${T[3]},Uji AN Nasi,Reguler,1,0`,
      `${T[4]},Uji AN Nasi,Reguler,-1,5000`,
    ),
  );
  assert.equal(res.status, 201);
  assert.equal(res.body.data.baris_diterima, 1);
  assert.deepEqual(res.body.data.kesalahan.map((k) => k.baris), [2, 3, 4, 5]);
});

test('upload ulang: tanggal yang sama diganti, tidak dobel, tanggal lain tetap', async () => {
  const pertama = await unggah(
    csv(`${T[0]},Uji AN Nasi,Reguler,10,5000`, `${T[0]},Uji AN Bakakak,Besar,2,125000`, `${T[1]},Uji AN Nasi,Reguler,4,5000`),
  );
  assert.equal(pertama.status, 201);

  const kedua = await unggah(csv(`${T[0]},Uji AN Nasi,Reguler,11,5500`));
  assert.equal(kedua.status, 201);
  assert.deepEqual(kedua.body.data.tanggal_diganti, [T[0]]);

  const simpan = await barisTersimpan();
  assert.deepEqual(
    simpan.map((r) => [r.tanggal, r.nama_menu, r.jumlah, r.harga_satuan]),
    [
      [T[0], 'Uji AN Nasi', 11, 5500], // Bakakak T0 ikut hilang: seluruh tanggal diganti isi berkas baru
      [T[1], 'Uji AN Nasi', 4, 5000],
    ],
  );

  // Berkas yang sama dikirim lagi -> hasil sama, tidak menggandakan
  assert.equal((await unggah(csv(`${T[0]},Uji AN Nasi,Reguler,11,5500`))).status, 201);
  assert.equal((await barisTersimpan()).length, 2);
});

test('tanggal yang ada baris salahnya dilewati: data lama tanggal itu tetap utuh', async () => {
  await unggah(csv(`${T[0]},Uji AN Nasi,Reguler,10,5000`, `${T[0]},Uji AN Bakakak,Besar,2,125000`));
  const res = await unggah(
    csv(`${T[0]},Uji AN Nasi,Reguler,99,5000`, `${T[0]},Uji AN Bakakak,Raksasa,1,125000`, `${T[1]},Uji AN Nasi,Reguler,3,5000`),
  );
  assert.equal(res.status, 201);
  const d = res.body.data;
  assert.deepEqual(d.tanggal_dilewati, [T[0]]);
  assert.deepEqual(d.tanggal_diterima, [T[1]]);
  assert.equal(d.baris_dilewati, 1);
  assert.equal(d.baris_diterima, 1);
  const t0 = (await barisTersimpan()).filter((r) => r.tanggal === T[0]);
  assert.deepEqual(t0.map((r) => r.jumlah), [2, 10]);
});

test('semua baris salah -> 400, data lama tidak disentuh, tidak ada catatan upload', async () => {
  await unggah(csv(`${T[0]},Uji AN Nasi,Reguler,10,5000`));
  const sebelum = await db('analytics_imports').count('* as n').first();
  const res = await unggah(csv(`${T[0]},Uji AN Nasi,Reguler,0,5000`, 'kemarin,Uji AN Nasi,Reguler,1,5000'));
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Tidak ada baris yang bisa diterima');
  assert.deepEqual(res.body.errors.map((e) => e.field), ['baris 1', 'baris 2']);
  assert.equal((await db('analytics_imports').count('* as n').first()).n, sebelum.n);
  assert.deepEqual((await barisTersimpan()).map((r) => r.jumlah), [10]);
});

test('kesalahan tingkat berkas', async () => {
  const kirim = async (isi, opsi) => {
    const res = await unggah(isi, opsi);
    return [res.status, res.body.message];
  };
  assert.deepEqual(await kirim('tanggal,nama_menu,jumlah\n2025-01-01,Nasi,1'), [400, 'Kolom wajib tidak ada: nama_varian, harga_satuan']);
  assert.deepEqual(await kirim(`${JUDUL}\n"${T[0]},Uji AN Nasi,Reguler,1,5000`), [400, 'Format CSV tidak sesuai']);
  assert.deepEqual(await kirim(JUDUL), [400, 'Berkas tidak berisi baris data']);
  // NUL (mis. berkas UTF-16 "Unicode Text" dari Excel) -> 400 yang jelas, bukan 500 dari PostgreSQL
  const nul = 'Berkas berisi karakter yang tidak didukung. Simpan ulang dari Excel sebagai "CSV UTF-8"';
  assert.deepEqual(await kirim(csv(`${T[0]},Uji AN Na\u0000si,Reguler,1,5000`)), [400, nul]);
  assert.deepEqual(await kirim(Buffer.from(csv(`${T[0]},Uji AN Nasi,Reguler,1,5000`), 'utf16le')), [400, nul]);
  assert.deepEqual(await kirim('\n\n'), [400, 'Berkas CSV kosong']);
  assert.deepEqual(await kirim(Buffer.alloc(0)), [400, 'Berkas kosong']);
  assert.deepEqual(await kirim(csv(`${T[0]},Uji AN Nasi,Reguler,1,5000`), { nama: 'data.xlsx' }), [415, 'Berkas harus berformat .csv']);
  assert.deepEqual(await kirim(csv(`${T[0]},Uji AN Nasi,Reguler,1,5000`), { field: 'file' }), [400, 'Kirim tepat satu berkas di field "berkas"']);
  const besar = Buffer.concat([Buffer.from(`${JUDUL}\n`), Buffer.alloc(5 * 1024 * 1024, 'a')]);
  assert.deepEqual(await kirim(besar), [413, 'Berkas melebihi 5 MB']);

  const json = await request(app).post(URL).set('Authorization', `Bearer ${tiket.manager}`).send({ isi: 'x' });
  assert.equal(json.status, 400);
  assert.match(json.body.message, /multipart\/form-data/);
  assert.equal((await barisTersimpan()).length, 0);
});

test('dua upload bersamaan untuk tanggal yang sama: tidak dobel, salah satunya tercatat mengganti', async () => {
  const [a, b] = await Promise.all([
    unggah(csv(`${T[0]},Uji AN Nasi,Reguler,1,5000`)),
    unggah(csv(`${T[0]},Uji AN Nasi,Reguler,2,5000`)),
  ]);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal([a, b].filter((r) => r.body.data.tanggal_diganti.length === 1).length, 1);
  assert.equal((await barisTersimpan()).length, 1);
});

// ----- GET /analytics/uploads dan GET /analytics/uploads/:id -----

const lihat = (url, peran = 'manager') => {
  const r = request(app).get(`/api/v1/analytics${url}`);
  if (peran) r.set('Authorization', `Bearer ${tiket[peran]}`);
  return r;
};

test('lihat data: tanpa login 401, kasir 403, id/tanggal salah 400, id tidak ada 404', async () => {
  assert.equal((await lihat('/uploads', null)).status, 401);
  assert.equal((await lihat('/uploads', 'kasir')).status, 403);
  assert.equal((await lihat('/uploads/1', 'kasir')).status, 403);
  assert.equal((await lihat('/uploads/abc')).status, 400);
  assert.equal((await lihat('/uploads?limit=101')).status, 400);
  assert.equal((await lihat('/uploads/1?dari=2025-02-30')).status, 400);
  const terbalik = await lihat('/uploads/1?dari=2025-01-05&sampai=2025-01-01');
  assert.equal(terbalik.status, 400);
  assert.equal(terbalik.body.errors[0].message, 'dari tidak boleh setelah sampai');
  const tidakAda = await lihat('/uploads/999999999');
  assert.equal(tidakAda.status, 404);
  assert.equal(tidakAda.body.message, 'Data upload tidak ditemukan');
});

test('daftar upload: terbaru dulu, angka hidup berkurang saat tanggalnya diganti upload lain', async () => {
  const a = await unggah(
    csv(`${T[0]},Uji AN Nasi,Reguler,10,5000`, `${T[0]},Uji AN Bakakak,Besar,2,125000`, `${T[1]},Uji AN Nasi,Reguler,4,5000`, `${T[1]},x,Reguler,0,1`),
    { nama: 'pertama.csv' },
  );
  const b = await unggah(csv(`${T[1]},Uji AN Nasi,Reguler,5,5000`, `${T[2]},Uji AN Nasi,Reguler,6,5000`), { nama: 'kedua.csv' });
  // T1 di berkas pertama punya baris salah -> dilewati; berkas kedua mengisi T1 dan T2
  assert.deepEqual(a.body.data.tanggal_dilewati, [T[1]]);

  const res = await lihat('/uploads?limit=100');
  assert.equal(res.status, 200);
  const milikUji = res.body.data.items.filter((i) => [a.body.data.id, b.body.data.id].includes(i.id));
  assert.deepEqual(
    milikUji.map((i) => [i.berkas, i.diunggah_oleh, i.baris_diterima, i.baris_ditolak, i.periode_mulai, i.periode_selesai, i.jumlah_baris, i.tanggal_terisi]),
    [
      ['kedua.csv', 'AN manager', 2, 0, T[1], T[2], 2, 2],
      ['pertama.csv', 'AN manager', 2, 1, T[0], T[0], 2, 1],
    ],
  );
  assert.ok(!Number.isNaN(Date.parse(milikUji[0].waktu_unggah)));
  assert.deepEqual(Object.keys(res.body.data.meta), ['page', 'limit', 'total']);

  // Upload ketiga mengganti T0 -> berkas pertama tidak punya data lagi (riwayatnya tetap ada)
  await unggah(csv(`${T[0]},Uji AN Nasi,Reguler,1,5000`), { nama: 'ketiga.csv' });
  const pertama = (await lihat(`/uploads/${a.body.data.id}`)).body.data;
  assert.equal(pertama.baris_diterima, 2);
  assert.equal(pertama.jumlah_baris, 0);
  assert.equal(pertama.tanggal_terisi, 0);
  assert.deepEqual(pertama.tanggal, []);
});

test('rincian upload: per tanggal, total porsi dan penjualan, filter dan halaman', async () => {
  const res = await unggah(
    csv(
      `${T[0]},Uji AN Nasi,Reguler,10,5000`,
      `${T[0]},Uji AN Bakakak,Besar,2,125000`,
      `${T[1]},Uji AN Nasi,Reguler,4,5000`,
      `${T[2]},Uji AN Bakakak,Sedang,10000,1000000`, // 10 miliar: lewat batas int, harus tetap benar
      `${T[3]},Uji AN Nasi,Reguler,1,5000`,
    ),
  );
  const id = res.body.data.id;

  const semua = (await lihat(`/uploads/${id}`)).body.data;
  assert.equal(semua.berkas, 'penjualan.csv');
  assert.deepEqual(semua.tanggal, [
    { tanggal: T[0], jumlah_baris: 2, total_porsi: 12, total_penjualan: 300000 },
    { tanggal: T[1], jumlah_baris: 1, total_porsi: 4, total_penjualan: 20000 },
    { tanggal: T[2], jumlah_baris: 1, total_porsi: 10000, total_penjualan: 10000000000 },
    { tanggal: T[3], jumlah_baris: 1, total_porsi: 1, total_penjualan: 5000 },
  ]);
  assert.deepEqual(semua.meta, { page: 1, limit: 30, total: 4 });

  const saring = (await lihat(`/uploads/${id}?dari=${T[1]}&sampai=${T[2]}`)).body.data;
  assert.deepEqual(saring.tanggal.map((t) => t.tanggal), [T[1], T[2]]);
  assert.equal(saring.meta.total, 2);

  const halaman2 = (await lihat(`/uploads/${id}?limit=3&page=2`)).body.data;
  assert.deepEqual(halaman2.tanggal.map((t) => t.tanggal), [T[3]]);
  assert.deepEqual(halaman2.meta, { page: 2, limit: 3, total: 4 });
});
