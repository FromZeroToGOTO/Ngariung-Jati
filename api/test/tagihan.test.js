/**
 * Tes tagihan dan pembayaran SIMULASI (kontrak API kelompok H):
 *   POST /public/sessions/:token/bill, POST /sessions/:id/bill, GET /public/sessions/:token/bill,
 *   POST /public/sessions/:token/payments/:id/confirm, GET /bills, PATCH /payments/:id/pay, GET /reports/daily
 *
 * Yang diuji:
 *   - tagihan dibuat di akhir (semua disajikan)
 *   - pesanan tambahan: selama belum ada yang dibayar tagihan dibuka ulang lalu diminta lagi (nomor sama);
 *     setelah ada yang dibayar atau lunas, pesanan baru ditolak
 *   - tiga cara bagi: tidak dibagi, bagi rata (sisa rupiah ke bagian pertama), per menu (porsi terbagi habis)
 *   - atur ulang pembagian hanya sebelum ada yang dibayar
 *   - bayar QRIS di meja hanya untuk bagian milik kunjungan itu; bayar di kasir dengan kembalian
 *   - semua bagian berhasil -> lunas, survei terbuka, kunjungan bisa diselesaikan
 *   - laporan harian Excel 5 sheet bertanda SIMULASI (termasuk menu yang dihapus dan siapa yang menghapus)
 *   - pajak (pengaturan tagihan.pajak_persen): ditambahkan di atas subtotal, ikut dibagi, tarif dicatat di tagihan.
 *     Tes lain memakai pajak 0 supaya angkanya tetap sederhana; tes pajak menyalakannya sendiri.
 *
 * Data uji: meja TG*, menu "Uji TG", akun tg_*, dihapus di akhir.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import ExcelJS from 'exceljs';
import { io as sambung } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { PERINGATAN_SIMULASI } = await import('../src/services/laporan.service.js');
const { hariIniWib } = await import('../src/utils/tanggal.js');

const app = createApp();
const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];
const tiket = {};
const idUser = {};
const meja = {};
const varian = {};
let server;
let realtime;
let alamat;
const semuaSoket = [];
let pajakAsli;
const KUNCI_PAJAK = 'tagihan.pajak_persen';

/** Atur tarif pajak di pengaturan (baris dibuat bila belum ada) */
const aturPajak = (persen) =>
  db('settings')
    .insert({ kunci: KUNCI_PAJAK, nilai: JSON.stringify(persen), deskripsi: 'uji' })
    .onConflict('kunci')
    .merge({ nilai: JSON.stringify(persen) });

const hapusKunjunganUji = async () => {
  const idMeja = db('tables').where('nomor', 'like', 'TG%').select('id');
  const idKunjungan = db('dining_sessions').whereIn('table_id', idMeja).select('id');
  const idTagihan = db('bills').whereIn('dining_session_id', idKunjungan).select('id');
  const idPesanan = db('orders').whereIn('dining_session_id', idKunjungan).select('id');
  await db('payments').whereIn('bill_id', idTagihan).del();
  await db('bills').whereIn('dining_session_id', idKunjungan).del();
  await db('order_items').whereIn('order_id', idPesanan).del();
  await db('orders').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('table_id', idMeja).del();
  await db('tables').where('nomor', 'like', 'TG%').update({ gabung_dengan: null, status: 'kosong' });
};

const hapusDataUji = async () => {
  await hapusKunjunganUji();
  await db('tables').where('nomor', 'like', 'TG%').del();
  const idMenu = db('menu_items').where('nama', 'like', 'Uji TG%').select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', 'Uji TG%').del();
  await db('users').where('username', 'like', 'tg\\_%').del();
};

before(async () => {
  await hapusDataUji();
  pajakAsli = await db('settings').where({ kunci: KUNCI_PAJAK }).first();
  const akun = await db('users')
    .insert(PERAN.map((peran) => ({ nama: `TG ${peran}`, username: `tg_${peran}`, password_hash: 'x', peran })))
    .returning(['id', 'peran']);
  for (const a of akun) {
    idUser[a.peran] = a.id;
    tiket[a.peran] = jwt.sign({ peran: a.peran, mfa: true }, env.jwtSecret, { subject: String(a.id), expiresIn: '1h' });
  }
  const baris = await db('tables')
    .insert(['TG1', 'TG2', 'TG3'].map((nomor) => ({ nomor, area: 'saung', kapasitas: 6, qr_token: `tgqr${crypto.randomBytes(18).toString('base64url')}` })))
    .returning(['id', 'nomor', 'qr_token']);
  for (const m of baris) meja[m.nomor] = m;
  for (const [kunci, nama, harga] of [
    ['paket', 'Uji TG Paket', 50000],
    ['nasi', 'Uji TG Nasi', 7000],
    ['kerupuk', 'Uji TG Kerupuk', 2],
  ]) {
    const [m] = await db('menu_items').insert({ nama, kategori: 'makanan', kelas_masak: 'cepat' }).returning('id');
    [{ id: varian[kunci] }] = await db('menu_variants').insert({ menu_item_id: m.id, nama: 'Reguler', harga }).returning('id');
  }

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await hapusKunjunganUji();
  resetBatasPermintaan();
  await aturPajak(0);
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await hapusDataUji();
  if (pajakAsli) await db('settings').where({ kunci: KUNCI_PAJAK }).update({ nilai: JSON.stringify(pajakAsli.nilai), deskripsi: pajakAsli.deskripsi });
  else await db('settings').where({ kunci: KUNCI_PAJAK }).del();
  await db.destroy();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const kasir = sebagai('kasir');

const bukaMeja = async (nomor, orang = 4) => {
  const res = await sebagai('penerima_tamu').post('/sessions', { table_ids: [meja[nomor].id], jumlah_orang: orang });
  assert.equal(res.status, 201);
  return res.body.data;
};
/** Token kunjungan aktif meja ini: HP tamu mendapatkannya setelah memasukkan PIN meja */
const tokenAktif = async (nomor) =>
  (await db('dining_sessions').where({ table_id: meja[nomor].id, status: 'aktif' }).first('token'))?.token;
/** Pesan lewat QR dari HP yang sudah memasukkan PIN (jawaban apa adanya) */
const pesanQr = async (nomor, items) =>
  request(app).post(`/api/v1/public/tables/${meja[nomor].qr_token}/orders`).send({ items, session_token: await tokenAktif(nomor) });
const pesan = async (nomor, items) => {
  const res = await pesanQr(nomor, items);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};
const sajikan = async (idPesanan) => {
  assert.equal((await sebagai('dapur').patch(`/orders/${idPesanan}/status`, { status: 'siap_saji' })).status, 200);
  assert.equal((await sebagai('waiters').patch(`/orders/${idPesanan}/status`, { status: 'disajikan' })).status, 200);
};
/** Buka meja, pesan, sajikan. items = [[kunci varian, jumlah], ...] */
const siapDitagih = async (nomor, items, orang = 4) => {
  const kunjungan = await bukaMeja(nomor, orang);
  const p = await pesan(
    nomor,
    items.map(([k, jumlah]) => ({ menu_variant_id: varian[k], jumlah })),
  );
  await sajikan(p.id);
  return { kunjungan, pesanan: p };
};
const mintaTagihan = (token, body) => request(app).post(`/api/v1/public/sessions/${token}/bill`).send(body);
/** Tamu menekan "Saya sudah bayar" (QRIS statis): bagian jadi menunggu_konfirmasi */
const klaim = (token, idBayar) => request(app).post(`/api/v1/public/sessions/${token}/payments/${idBayar}/confirm`);
/** Klaim dari meja lalu kasir mengonfirmasi uang masuk. Klaim gagal -> jawaban klaim itu */
const konfirmasi = async (token, idBayar) => {
  const k = await klaim(token, idBayar);
  if (k.status !== 200) return k;
  return sebagai('kasir').patch(`/payments/${idBayar}/pay`, { metode: 'qris_simulasi' });
};

const hp = (auth) =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    semuaSoket.push(socket);
    socket.once('connect', () => selesai(socket));
    socket.once('connect_error', gagal);
  });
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
const join = (socket, permintaan) => new Promise((selesai) => socket.emit('join', permintaan, selesai));
const lihatKunjungan = async (token) => (await request(app).get(`/api/v1/public/sessions/${token}`)).body.data;

// ------------------------------------------------------------------ buat tagihan

test('buat tagihan: hanya setelah ada pesanan dan semuanya disajikan', async () => {
  const k = await bukaMeja('TG1');
  const kosong = await mintaTagihan(k.token, { metode_split: 'tidak_dibagi' });
  assert.equal(kosong.status, 409);
  assert.equal(kosong.body.message, 'Belum ada pesanan untuk ditagih');

  const p = await pesan('TG1', [{ menu_variant_id: varian.paket, jumlah: 1 }]);
  const belum = await mintaTagihan(k.token, { metode_split: 'tidak_dibagi' });
  assert.equal(belum.status, 409);
  assert.equal(belum.body.message, 'Masih ada pesanan yang belum disajikan');

  await sajikan(p.id);
  assert.equal((await mintaTagihan(k.token, { metode_split: 'tidak_dibagi' })).status, 201);
  assert.equal((await mintaTagihan('tidakada1234567890abc', { metode_split: 'tidak_dibagi' })).status, 404);
  assert.equal((await mintaTagihan(k.token, { metode_split: 'acak' })).status, 400);
});

test('tidak dibagi: satu bagian, nomor INV hari ini, QR simulasi, kabar ke kasir', async () => {
  const { kunjungan } = await siapDitagih('TG1', [
    ['paket', 1],
    ['nasi', 2],
  ]);
  const hpKasir = await hp({ token: tiket.kasir });
  const kabar = tungguEvent(hpKasir, 'tagihan:diminta', (isi) => isi.meja.includes('TG1'));

  const res = await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' });
  assert.equal(res.status, 201);
  const t = res.body.data;
  assert.match(t.nomor, new RegExp(`^INV-${hariIniWib().replaceAll('-', '')}-\\d{4,}$`));
  assert.deepEqual(t.meja, ['TG1']);
  assert.equal(t.total, 64000);
  assert.equal(t.metode_split, 'tidak_dibagi');
  assert.equal(t.status, 'belum_lunas');
  assert.equal(t.simulasi, true);
  assert.deepEqual([t.terbayar, t.sisa], [0, 64000]);
  assert.equal(t.bagian.length, 1);
  const [b] = t.bagian;
  assert.equal(b.jumlah, 64000);
  assert.equal(b.status, 'menunggu');
  assert.match(b.kode_referensi, /^SIM-QR-[A-Z0-9]{6}$/);
  assert.equal(b.qr_string, `SIMULASI|${t.nomor}|${b.kode_referensi}|64000`);
  assert.deepEqual(await kabar, { nomor: t.nomor, meja: ['TG1'], total: 64000, metode_split: 'tidak_dibagi' });

  const halaman = await lihatKunjungan(kunjungan.token);
  assert.equal(halaman.status_tagihan, 'belum_lunas');
  assert.equal(halaman.bisa_pesan, true, 'belum ada yang dibayar: pesanan tambahan masih boleh (tagihan dibuka ulang)');
  assert.equal(halaman.bisa_minta_tagihan, false, 'tagihan sudah berlaku');
});

// ------------------------------------------------------------------ pesanan tambahan setelah tagihan dibuat

test('pesanan tambahan sebelum ada yang dibayar: tagihan dibuka ulang, lalu diminta lagi dengan nomor yang sama', async () => {
  const { kunjungan } = await siapDitagih('TG1', [['paket', 1]]);
  const awal = (await mintaTagihan(kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 })).body.data;
  const hpKasir = await hp({ token: tiket.kasir });
  const hpTamu = await hp({});
  assert.deepEqual(await join(hpTamu, { tipe: 'kunjungan', token: kunjungan.token }), { ok: true });
  const dibukaUlang = (isi) => isi.nomor === awal.nomor && isi.bagian.length === 0;
  const kabarKasir = tungguEvent(hpKasir, 'tagihan:berubah', dibukaUlang);
  const kabarTamu = tungguEvent(hpTamu, 'tagihan:berubah', dibukaUlang);

  // Tamu menambah pesanan dari QR meja: diterima, bagian yang belum dibayar ikut dibatalkan
  const tambahan = await pesan('TG1', [{ menu_variant_id: varian.nasi, jumlah: 2 }]);
  assert.deepEqual(await kabarKasir, { nomor: awal.nomor, meja: ['TG1'], status: 'belum_lunas', terbayar: 0, sisa: 50000, bagian: [] });
  await kabarTamu;
  assert.deepEqual(
    (await db('payments').where({ bill_id: awal.id }).orderBy('id')).map((p) => p.status),
    ['dibatalkan', 'dibatalkan'],
  );

  // Sampai diminta lagi, bagi tamu dan kasir belum ada tagihan yang bisa dibayar
  const halaman = await lihatKunjungan(kunjungan.token);
  assert.deepEqual([halaman.status_tagihan, halaman.bisa_pesan, halaman.bisa_minta_tagihan], ['belum_ada', true, false]);
  const struk = await request(app).get(`/api/v1/public/sessions/${kunjungan.token}/bill`);
  assert.equal(struk.status, 404);
  assert.equal(struk.body.message, 'Tagihan belum dibuat');
  const antreanKasir = (await kasir.get('/bills?status=belum_lunas&limit=100')).body.data.items;
  assert.ok(!antreanKasir.some((t) => t.nomor === awal.nomor), 'tidak tampil di antrean kasir');
  const aktif = (await kasir.get('/sessions/active')).body.data.items.find((k) => k.id === kunjungan.id);
  assert.deepEqual([aktif.status_tagihan, aktif.bisa_pesan], ['belum_ada', true]);
  assert.equal((await konfirmasi(kunjungan.token, awal.bagian[0].id)).status, 404, 'bagian lama tidak bisa dibayar');

  // Pesanan lain selama masih dibuka ulang juga diterima
  const tambahan2 = await pesan('TG1', [{ menu_variant_id: varian.kerupuk, jumlah: 1 }]);
  const belum = await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' });
  assert.equal(belum.status, 409);
  assert.equal(belum.body.message, 'Masih ada pesanan yang belum disajikan');

  // Setelah disajikan: diminta lagi -> 201, nomor sama, total baru, kasir dikabari "minta tagihan" lagi
  await sajikan(tambahan.id);
  await sajikan(tambahan2.id);
  assert.equal((await lihatKunjungan(kunjungan.token)).bisa_minta_tagihan, true);
  const kabarMinta = tungguEvent(hpKasir, 'tagihan:diminta', (isi) => isi.nomor === awal.nomor);
  const lagi = await mintaTagihan(kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 });
  assert.equal(lagi.status, 201);
  assert.equal(lagi.body.data.nomor, awal.nomor);
  assert.equal(lagi.body.data.total, 64002);
  assert.deepEqual(
    lagi.body.data.bagian.map((b) => [b.bagian_ke, b.jumlah, b.status]),
    [
      [1, 32001, 'menunggu'],
      [2, 32001, 'menunggu'],
    ],
  );
  assert.equal((await kabarMinta).total, 64002);
  assert.equal((await lihatKunjungan(kunjungan.token)).status_tagihan, 'belum_lunas');
  assert.equal((await kasir.get('/bills?status=belum_lunas&limit=100')).body.data.items.filter((t) => t.nomor === awal.nomor).length, 1);
});

test('pesanan tambahan ditolak setelah ada bagian yang dibayar atau tagihan lunas', async () => {
  const { kunjungan } = await siapDitagih('TG1', [['paket', 1]]);
  const t = (await mintaTagihan(kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 })).body.data;
  assert.equal((await konfirmasi(kunjungan.token, t.bagian[0].id)).status, 200);

  const lewatQr = await pesanQr('TG1', [{ menu_variant_id: varian.nasi, jumlah: 1 }]);
  assert.equal(lewatQr.status, 409);
  assert.equal(lewatQr.body.message, 'Sebagian tagihan sudah dibayar, pesanan baru tidak bisa ditambahkan. Silakan hubungi kasir');
  const lewatWaiters = await sebagai('waiters').post('/orders', {
    dining_session_id: kunjungan.id,
    items: [{ menu_variant_id: varian.nasi, jumlah: 1 }],
  });
  assert.equal(lewatWaiters.status, 409);
  assert.equal(lewatWaiters.body.message, lewatQr.body.message);
  assert.equal((await db('payments').where({ bill_id: t.id, status: 'menunggu' })).length, 1, 'bagian yang belum dibayar tetap ada');

  // HP tamu membaca bisa_pesan dari halaman kunjungannya (GET /public/tables/:qr_token tidak lagi memberi data
  // kunjungan sebelum PIN, K3)
  assert.equal((await lihatKunjungan(kunjungan.token)).bisa_pesan, false);
  const aktif = (await kasir.get('/sessions/active')).body.data.items.find((k) => k.id === kunjungan.id);
  assert.deepEqual([aktif.status_tagihan, aktif.bisa_pesan], ['belum_lunas', false]);

  assert.equal((await konfirmasi(kunjungan.token, t.bagian[1].id)).status, 200);
  const setelahLunas = await pesanQr('TG1', [{ menu_variant_id: varian.nasi, jumlah: 1 }]);
  assert.equal(setelahLunas.status, 409);
  assert.equal(setelahLunas.body.message, 'Tagihan sudah lunas, pesanan baru tidak bisa ditambahkan');
});

test('tagihan dibuka ulang: pesanan tambahan masih bisa dibatalkan dapur, lalu tagihan diminta lagi', async () => {
  const { kunjungan } = await siapDitagih('TG1', [['paket', 1]]);
  const awal = (await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' })).body.data;
  const tambahan = await pesan('TG1', [{ menu_variant_id: varian.nasi, jumlah: 1 }]);

  const batal = await sebagai('dapur').patch(`/orders/${tambahan.id}/cancel`, { alasan_batal: 'Habis' });
  assert.equal(batal.status, 200, JSON.stringify(batal.body));

  const lagi = await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' });
  assert.equal(lagi.status, 201);
  assert.equal(lagi.body.data.nomor, awal.nomor);
  assert.equal(lagi.body.data.total, 50000, 'pesanan yang dibatalkan tidak ditagih');
});

test('menu disajikan tetapi tidak sampai ke meja: kasir menghapusnya, tagihan dibuka ulang dan dihitung ulang', async () => {
  const { kunjungan, pesanan } = await siapDitagih('TG1', [
    ['paket', 1],
    ['nasi', 1],
  ]);
  const awal = (await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' })).body.data;
  assert.equal(awal.total, 57000);

  const nasi = pesanan.items.find((i) => i.nama_menu === 'Uji TG Nasi');
  const hapus = await kasir.patch(`/orders/${pesanan.id}/items/${nasi.id}/cancel`, { alasan_batal: 'Tidak sampai ke meja' });
  assert.equal(hapus.status, 200, JSON.stringify(hapus.body));
  const baris = await db('order_items').where({ id: nasi.id }).first('dibatalkan_peran', 'alasan_batal');
  assert.deepEqual(baris, { dibatalkan_peran: 'kasir', alasan_batal: 'Tidak sampai ke meja' });
  const bagianLama = await db('payments').where({ id: awal.bagian[0].id }).first('status');
  assert.equal(bagianLama.status, 'dibatalkan', 'bagian lama dibatalkan, tagihan dibuka ulang');

  const lagi = await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' });
  assert.equal(lagi.status, 201);
  assert.equal(lagi.body.data.nomor, awal.nomor, 'nomor tagihan tetap');
  assert.equal(lagi.body.data.total, 50000, 'nasi yang dihapus tidak ditagih');

  // Setelah lunas, menu tidak bisa dihapus lagi
  assert.equal((await konfirmasi(kunjungan.token, lagi.body.data.bagian[0].id)).status, 200);
  const paket = pesanan.items.find((i) => i.nama_menu === 'Uji TG Paket');
  const telat = await kasir.patch(`/orders/${pesanan.id}/items/${paket.id}/cancel`, { alasan_batal: 'Salah antar' });
  assert.equal(telat.status, 409);
  assert.equal(telat.body.message, 'Tagihan sudah lunas, menu tidak bisa dihapus');
});

test('bagi rata: sisa rupiah masuk bagian pertama, bagian Rp0 ditolak', async () => {
  const { kunjungan } = await siapDitagih('TG1', [['paket', 5]]);
  const res = await mintaTagihan(kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 3 });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.total, 250000);
  assert.deepEqual(
    res.body.data.bagian.map((b) => [b.bagian_ke, b.jumlah]),
    [
      [1, 83334],
      [2, 83333],
      [3, 83333],
    ],
  );

  const kecil = await siapDitagih('TG2', [['kerupuk', 1]]);
  const nol = await mintaTagihan(kecil.kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 3 });
  assert.equal(nol.status, 400);
  assert.equal(nol.body.errors[0].field, 'jumlah_bagian');
  for (const body of [
    { metode_split: 'bagi_rata', jumlah_bagian: 1 },
    { metode_split: 'bagi_rata', jumlah_bagian: 31 },
    { metode_split: 'bagi_rata' },
    { metode_split: 'tidak_dibagi', jumlah_bagian: 2 },
  ]) {
    assert.equal((await mintaTagihan(kecil.kunjungan.token, body)).status, 400, JSON.stringify(body));
  }
});

test('per menu: setiap porsi terbagi habis ke tepat satu orang', async () => {
  const { kunjungan, pesanan } = await siapDitagih('TG1', [
    ['paket', 1],
    ['nasi', 3],
  ]);
  const [paket, nasi] = pesanan.items;
  const kirim = (bagian) => mintaTagihan(kunjungan.token, { metode_split: 'per_item', bagian });

  const kurang = await kirim([
    { nama_pembayar: 'Andi', items: [{ order_item_id: paket.id, jumlah: 1 }] },
    { nama_pembayar: 'Budi', items: [{ order_item_id: nasi.id, jumlah: 2 }] },
  ]);
  assert.equal(kurang.status, 400);
  assert.deepEqual(kurang.body.errors, [{ field: 'bagian', message: 'Uji TG Nasi: 1 porsi belum dibagi' }]);

  const lebih = await kirim([
    { nama_pembayar: 'Andi', items: [{ order_item_id: paket.id, jumlah: 1 }, { order_item_id: nasi.id, jumlah: 2 }] },
    { nama_pembayar: 'Budi', items: [{ order_item_id: nasi.id, jumlah: 2 }] },
  ]);
  assert.equal(lebih.status, 400);
  assert.equal(lebih.body.errors[0].message, 'Uji TG Nasi: dibagi 4 porsi, padahal dipesan 3');

  const asing = await kirim([
    { items: [{ order_item_id: 999999999, jumlah: 1 }] },
    { items: [{ order_item_id: nasi.id, jumlah: 3 }] },
  ]);
  assert.equal(asing.status, 400);
  assert.equal(asing.body.errors[0].field, 'bagian[0].items[0].order_item_id');
  assert.equal((await kirim([{ items: [{ order_item_id: paket.id, jumlah: 1 }] }])).status, 400, 'minimal 2 orang');

  const res = await kirim([
    { nama_pembayar: ' Andi ', items: [{ order_item_id: paket.id, jumlah: 1 }, { order_item_id: nasi.id, jumlah: 1 }] },
    { nama_pembayar: 'Budi', items: [{ order_item_id: nasi.id, jumlah: 2 }] },
  ]);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const [andi, budi] = res.body.data.bagian;
  assert.deepEqual([andi.nama_pembayar, andi.jumlah, budi.nama_pembayar, budi.jumlah], ['Andi', 57000, 'Budi', 14000]);
  assert.deepEqual(
    andi.rincian.map((r) => [r.nama_menu, r.jumlah, r.subtotal]),
    [
      ['Uji TG Paket', 1, 50000],
      ['Uji TG Nasi', 1, 7000],
    ],
  );
  assert.equal(andi.jumlah + budi.jumlah, res.body.data.total);
});

test('atur ulang pembagian: boleh sebelum ada yang dibayar, nomor tetap, bagian lama dibatalkan', async () => {
  const { kunjungan } = await siapDitagih('TG1', [['paket', 2]]);
  const awal = (await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' })).body.data;
  const ulang = await mintaTagihan(kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 });
  assert.equal(ulang.status, 200);
  assert.equal(ulang.body.data.nomor, awal.nomor);
  assert.deepEqual(
    ulang.body.data.bagian.map((b) => [b.bagian_ke, b.jumlah]),
    [
      [1, 50000],
      [2, 50000],
    ],
  );
  assert.equal((await db('payments').where({ id: awal.bagian[0].id }).first()).status, 'dibatalkan', 'riwayat tetap ada');
  assert.equal((await konfirmasi(kunjungan.token, awal.bagian[0].id)).status, 404, 'bagian lama tidak bisa dibayar');

  assert.equal((await konfirmasi(kunjungan.token, ulang.body.data.bagian[0].id)).status, 200);
  const tolak = await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' });
  assert.equal(tolak.status, 409);
  assert.equal(tolak.body.message, 'Sebagian tagihan sudah dibayar, pembagian tidak bisa diubah');
});

test('atur ulang pembagian: kasir hanya mendapat tagihan:diminta sekali, perubahan lewat tagihan:berubah', async () => {
  const { kunjungan } = await siapDitagih('TG1', [['paket', 2]]);
  const hpKasir = await hp({ token: tiket.kasir });
  const diminta = [];
  const catat = (isi) => {
    if (isi.meja.includes('TG1')) diminta.push(isi);
  };
  hpKasir.on('tagihan:diminta', catat);
  try {
    assert.equal((await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' })).status, 201);
    const berubah = tungguEvent(hpKasir, 'tagihan:berubah', (isi) => isi.bagian?.length === 2);
    assert.equal((await mintaTagihan(kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 })).status, 200);
    await berubah;
    assert.equal(diminta.length, 1, 'atur ulang tidak mengirim "minta tagihan" lagi');
  } finally {
    hpKasir.off('tagihan:diminta', catat);
  }
});

test('minta/atur ulang tagihan dari HP dibatasi 10 kali per menit per kunjungan; token asal-asalan tidak dihitung', async () => {
  const tokenAsing = 'tokenyangtidakada1234567890';
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await mintaTagihan(tokenAsing, { metode_split: 'tidak_dibagi' })).status, 404);
  }
  const ke11 = await mintaTagihan(tokenAsing, { metode_split: 'tidak_dibagi' });
  assert.equal(ke11.status, 429);
  assert.equal(ke11.body.message, 'Terlalu sering mengubah tagihan, tunggu sebentar');

  for (let i = 0; i < 12; i += 1) {
    assert.equal((await mintaTagihan('pendek!', { metode_split: 'tidak_dibagi' })).status, 404);
  }
});

// ------------------------------------------------------------------ bayar

test('bayar QRIS di meja: hanya bagian milik kunjungan ini, sekali saja, semua berhasil -> lunas', async () => {
  const a = await siapDitagih('TG1', [['paket', 2]]);
  const b = await siapDitagih('TG2', [['nasi', 1]]);
  const tagihan = (await mintaTagihan(a.kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 })).body.data;
  await mintaTagihan(b.kunjungan.token, { metode_split: 'tidak_dibagi' });
  const [b1, b2] = tagihan.bagian;

  const pelanggan = await hp({});
  await new Promise((selesai) => pelanggan.emit('join', { tipe: 'kunjungan', token: a.kunjungan.token }, selesai));

  const mejaLain = await konfirmasi(b.kunjungan.token, b1.id);
  assert.equal(mejaLain.status, 404, 'token meja lain');
  assert.equal(mejaLain.body.message, 'Pembayaran tidak ditemukan');

  // QRIS statis: tamu lapor sudah bayar -> menunggu konfirmasi kasir, belum terhitung terbayar
  const lapor = await klaim(a.kunjungan.token, b1.id);
  assert.equal(lapor.status, 200);
  assert.equal(lapor.body.data.pembayaran.status, 'menunggu_konfirmasi');
  assert.ok(lapor.body.data.pembayaran.waktu_klaim);
  assert.equal(lapor.body.data.tagihan.terbayar, 0);
  assert.equal((await klaim(a.kunjungan.token, b1.id)).body.data.pembayaran.status, 'menunggu_konfirmasi', 'lapor lagi tidak berubah');
  // Sudah lapor bayar: tagihan terkunci, tidak bisa dibagi ulang
  assert.equal((await mintaTagihan(a.kunjungan.token, { metode_split: 'tidak_dibagi' })).status, 409);
  // Kasir tidak menemukan uangnya -> kembali menunggu; menolak lagi -> 409
  assert.equal((await sebagai('waiters').patch(`/payments/${b1.id}/reject`)).status, 403);
  const tolak = await sebagai('kasir').patch(`/payments/${b1.id}/reject`);
  assert.equal(tolak.status, 200);
  assert.deepEqual(
    { s: tolak.body.data.pembayaran.status, m: tolak.body.data.pembayaran.metode, w: tolak.body.data.pembayaran.waktu_klaim },
    { s: 'menunggu', m: null, w: null },
  );
  assert.equal((await sebagai('kasir').patch(`/payments/${b1.id}/reject`)).status, 409);

  const satu = await konfirmasi(a.kunjungan.token, b1.id);
  assert.equal(satu.status, 200);
  assert.deepEqual(
    { ...satu.body.data.pembayaran, waktu_bayar: undefined },
    { id: b1.id, bagian_ke: 1, jumlah: 50000, status: 'berhasil', metode: 'qris_simulasi', lokasi: 'meja', waktu_bayar: undefined },
  );
  assert.deepEqual(satu.body.data.tagihan, { nomor: tagihan.nomor, status: 'belum_lunas', terbayar: 50000, sisa: 50000 });
  const lagi = await klaim(a.kunjungan.token, b1.id);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Bagian ini sudah dibayar');

  const kabarLunas = tungguEvent(pelanggan, 'tagihan:berubah', (isi) => isi.status === 'lunas');
  const dua = await konfirmasi(a.kunjungan.token, b2.id);
  assert.equal(dua.body.data.tagihan.status, 'lunas');
  assert.equal(dua.body.data.tagihan.sisa, 0);
  const isi = await kabarLunas;
  assert.deepEqual(
    isi.bagian.map((x) => x.status),
    ['berhasil', 'berhasil'],
  );

  const sudahLunas = await mintaTagihan(a.kunjungan.token, { metode_split: 'tidak_dibagi' });
  assert.equal(sudahLunas.body.message, 'Tagihan sudah lunas');
  const halaman = (await request(app).get(`/api/v1/public/sessions/${a.kunjungan.token}`)).body.data;
  assert.equal(halaman.status_tagihan, 'lunas');
  assert.equal(halaman.bisa_survei, true);
  const { waktu_lunas: waktuLunas } = await db('bills').where({ nomor: tagihan.nomor }).first('waktu_lunas');
  assert.ok(waktuLunas);
  const aktif = (await kasir.get('/sessions/active')).body.data.items.find((k) => k.id === a.kunjungan.id);
  assert.equal(aktif.waktu_lunas, waktuLunas.toISOString(), 'kunjungan aktif membawa waktu lunas');
  assert.equal((await sebagai('kasir').patch(`/sessions/${a.kunjungan.id}/finish`)).status, 200, 'lunas -> bisa diselesaikan');
});

test('bayar di kasir: tunai dengan kembalian, uang kurang ditolak, QRIS di kasir, hak akses', async () => {
  const a = await siapDitagih('TG1', [
    ['paket', 1],
    ['nasi', 1],
  ]);
  const [bagian] = (await mintaTagihan(a.kunjungan.token, { metode_split: 'tidak_dibagi' })).body.data.bagian;

  assert.equal((await sebagai('waiters').patch(`/payments/${bagian.id}/pay`, { metode: 'tunai_kasir' })).status, 403);
  assert.equal((await kasir.patch(`/payments/${bagian.id}/pay`, { metode: 'transfer' })).status, 400);
  const kurang = await kasir.patch(`/payments/${bagian.id}/pay`, { metode: 'tunai_kasir', uang_diterima: 50000 });
  assert.equal(kurang.status, 400);
  assert.equal(kurang.body.message, 'Uang diterima kurang dari tagihan');

  const tunai = await kasir.patch(`/payments/${bagian.id}/pay`, { metode: 'tunai_kasir', uang_diterima: 100000 });
  assert.equal(tunai.status, 200);
  assert.equal(tunai.body.data.kembalian, 43000);
  assert.equal(tunai.body.data.pembayaran.lokasi, 'kasir');
  assert.equal(tunai.body.data.pembayaran.metode, 'tunai_kasir');
  assert.equal(tunai.body.data.tagihan.status, 'lunas');
  assert.equal((await db('payments').where({ id: bagian.id }).first()).diterima_oleh, idUser.kasir);
  assert.equal((await kasir.patch(`/payments/${bagian.id}/pay`, { metode: 'tunai_kasir' })).status, 409);
  assert.equal((await kasir.patch('/payments/999999999/pay', { metode: 'tunai_kasir' })).status, 404);

  const b = await siapDitagih('TG2', [['paket', 2]]);
  const [q1, q2] = (await mintaTagihan(b.kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 })).body.data.bagian;
  const qris = await kasir.patch(`/payments/${q1.id}/pay`, { metode: 'qris_simulasi', uang_diterima: 1 });
  assert.equal(qris.status, 200);
  assert.equal('kembalian' in qris.body.data, false, 'QRIS tanpa kembalian');
  const pas = await sebagai('manager').patch(`/payments/${q2.id}/pay`, { metode: 'tunai_kasir' });
  assert.equal(pas.status, 200);
  assert.equal('kembalian' in pas.body.data, false, 'tunai tanpa uang_diterima');
  assert.equal(pas.body.data.tagihan.status, 'lunas');
});

// ------------------------------------------------------------------ daftar dan struk

test('daftar tagihan kasir dan struk pelanggan', async () => {
  const a = await siapDitagih('TG1', [['paket', 1]]);
  // Pesanan kedua: Paket lagi (digabung di struk) + Nasi yang dibatalkan (tidak ditagih)
  const p2 = await pesan('TG1', [
    { menu_variant_id: varian.paket, jumlah: 2 },
    { menu_variant_id: varian.nasi, jumlah: 1 },
  ]);
  await sebagai('dapur').patch(`/orders/${p2.id}/items/${p2.items[1].id}/cancel`, { alasan_batal: 'Habis' });
  await sajikan(p2.id);

  const belum = await request(app).get(`/api/v1/public/sessions/${a.kunjungan.token}/bill`);
  assert.equal(belum.status, 404);
  assert.equal(belum.body.message, 'Tagihan belum dibuat');

  const dibuat = await sebagai('waiters').post(`/sessions/${a.kunjungan.id}/bill`, { metode_split: 'bagi_rata', jumlah_bagian: 2 });
  assert.equal(dibuat.status, 201, 'waiters boleh membuat tagihan untuk meja');
  assert.equal((await sebagai('dapur').post(`/sessions/${a.kunjungan.id}/bill`, { metode_split: 'tidak_dibagi' })).status, 403);

  const struk = (await request(app).get(`/api/v1/public/sessions/${a.kunjungan.token}/bill`)).body.data;
  assert.equal(struk.total, 150000);
  assert.deepEqual(struk.rincian, [{ nama_menu: 'Uji TG Paket', nama_varian: 'Reguler', harga_satuan: 50000, jumlah: 3, subtotal: 150000 }]);
  // Menu yang dihapus tetap terlihat di tagihan beserta siapa yang menghapus (1 Des), tetapi tidak dijumlahkan
  assert.deepEqual(
    struk.menu_dihapus.map(({ waktu_batal: _w, ...m }) => m),
    [{ nama_menu: 'Uji TG Nasi', nama_varian: 'Reguler', jumlah: 1, subtotal: 7000, alasan_batal: 'Habis', dibatalkan_peran: 'dapur' }],
  );
  const kartuKasir = (await kasir.get('/bills?status=belum_lunas&limit=100')).body.data.items.find((t) => t.nomor === struk.nomor);
  assert.equal(kartuKasir.menu_dihapus.length, 1, 'kartu tagihan kasir juga membawa menu yang dihapus');
  assert.equal(struk.bagian.length, 2);

  const daftar = (await kasir.get('/bills?limit=100')).body.data;
  const milikUji = daftar.items.find((t) => t.nomor === struk.nomor);
  assert.deepEqual(milikUji.meja, ['TG1']);
  assert.equal(milikUji.dining_session_id, a.kunjungan.id, 'kasir perlu id kunjungan untuk atur ulang dan selesaikan');
  assert.equal(struk.dining_session_id, undefined, 'tidak dibuka ke HP pelanggan');
  assert.deepEqual([milikUji.total, milikUji.terbayar, milikUji.sisa, milikUji.jumlah_bagian], [150000, 0, 150000, 2]);
  assert.equal(milikUji.bagian.length, 2);
  assert.equal(milikUji.bagian[0].status, 'menunggu');
  assert.ok(daftar.meta.total >= 1);

  await kasir.patch(`/payments/${milikUji.bagian[0].id}/pay`, { metode: 'qris_simulasi' });
  await kasir.patch(`/payments/${milikUji.bagian[1].id}/pay`, { metode: 'qris_simulasi' });
  assert.equal((await kasir.get('/bills?limit=100')).body.data.items.some((t) => t.nomor === struk.nomor), false, 'lunas keluar dari daftar bawaan');
  assert.ok((await kasir.get(`/bills?status=lunas&tanggal=${hariIniWib()}&limit=100`)).body.data.items.some((t) => t.nomor === struk.nomor));
  assert.equal((await kasir.get('/bills?tanggal=2026-02-30')).status, 400, 'tanggal yang tidak ada');
  assert.equal((await sebagai('penerima_tamu').get('/bills')).status, 403);
});

test('riwayat: tagihan kunjungan yang sudah selesai tetap memakai mejanya walau meja itu kini digabung tamu lain', async () => {
  const a = await siapDitagih('TG1', [['paket', 1]]);
  const t = (await mintaTagihan(a.kunjungan.token, { metode_split: 'tidak_dibagi' })).body.data;
  assert.equal((await kasir.patch(`/payments/${t.bagian[0].id}/pay`, { metode: 'tunai_kasir' })).status, 200);
  assert.equal((await kasir.patch(`/sessions/${a.kunjungan.id}/finish`)).status, 200);
  await db('tables').where({ nomor: 'TG1' }).update({ status: 'kosong' });

  // Tamu baru: TG2 meja utama, TG1 jadi meja gabungan
  const b = await sebagai('penerima_tamu').post('/sessions', { table_ids: [meja.TG2.id, meja.TG1.id], jumlah_orang: 8 });
  assert.equal(b.status, 201);

  const lunas = (await kasir.get(`/bills?status=lunas&tanggal=${hariIniWib()}&limit=100`)).body.data.items.find((x) => x.nomor === t.nomor);
  assert.deepEqual(lunas.meja, ['TG1']);
  assert.deepEqual((await request(app).get(`/api/v1/public/sessions/${a.kunjungan.token}`)).body.data.meja, ['TG1']);
  assert.deepEqual((await request(app).get(`/api/v1/public/sessions/${a.kunjungan.token}/bill`)).body.data.meja, ['TG1']);
  assert.deepEqual((await request(app).get(`/api/v1/public/sessions/${b.body.data.token}`)).body.data.meja, ['TG2', 'TG1']);
});

// ------------------------------------------------------------------ laporan harian

const ambilBiner = (res, selesai) => {
  const potongan = [];
  res.on('data', (p) => potongan.push(p));
  res.on('end', () => selesai(null, Buffer.concat(potongan)));
};

test('laporan harian Excel: 5 sheet bertanda SIMULASI, isinya cocok dengan tagihan, pembayaran, dan menu dihapus', async () => {
  const a = await siapDitagih('TG1', [
    ['paket', 2],
    ['nasi', 2],
  ]);
  const t = (await mintaTagihan(a.kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 2 })).body.data;
  await konfirmasi(a.kunjungan.token, t.bagian[0].id);
  await kasir.patch(`/payments/${t.bagian[1].id}/pay`, { metode: 'tunai_kasir', uang_diterima: 60000 });
  // Meja lain: nasi disajikan tetapi tidak sampai ke meja, dihapus waiters
  const b = await siapDitagih('TG2', [['nasi', 1]]);
  const hapus = await sebagai('waiters').patch(`/orders/${b.pesanan.id}/items/${b.pesanan.items[0].id}/cancel`, {
    alasan_batal: 'Tidak sampai ke meja',
  });
  assert.equal(hapus.status, 200, JSON.stringify(hapus.body));

  const tanggal = hariIniWib();
  const res = await kasir.get(`/reports/daily?tanggal=${tanggal}`).buffer(true).parse(ambilBiner);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /spreadsheetml/);
  assert.equal(res.headers['content-disposition'], `attachment; filename="laporan-harian-${tanggal}-SIMULASI.xlsx"`);

  const buku = new ExcelJS.Workbook();
  await buku.xlsx.load(res.body);
  assert.deepEqual(
    buku.worksheets.map((w) => w.name),
    ['Ringkasan', 'Tagihan', 'Pembayaran', 'Menu terjual', 'Menu dihapus'],
  );
  for (const ws of buku.worksheets) assert.equal(ws.getCell('A1').value, PERINGATAN_SIMULASI, ws.name);

  const barisTagihan = buku.getWorksheet('Tagihan').getRows(5, 500).find((r) => r.getCell(1).value === t.nomor);
  assert.deepEqual(
    [2, 4, 5, 6, 7, 8, 9, 10, 11].map((k) => barisTagihan.getCell(k).value),
    ['TG1', 'Bagi rata', 2, 114000, 0, 114000, 114000, 0, 'Lunas'],
  );
  const bayar = buku
    .getWorksheet('Pembayaran')
    .getRows(5, 500)
    .filter((r) => r.getCell(2).value === t.nomor)
    .map((r) => [r.getCell(5).value, r.getCell(6).value, r.getCell(7).value, r.getCell(9).value]);
  assert.deepEqual(bayar, [
    [57000, 'QRIS', 'Meja', 'TG kasir'],
    [57000, 'Tunai', 'Kasir', 'TG kasir'],
  ]);
  const menu = buku
    .getWorksheet('Menu terjual')
    .getRows(5, 500)
    .filter((r) => String(r.getCell(1).value).startsWith('Uji TG'))
    .map((r) => [r.getCell(1).value, r.getCell(3).value, r.getCell(4).value]);
  assert.deepEqual(menu, [
    ['Uji TG Nasi', 2, 14000],
    ['Uji TG Paket', 2, 100000],
  ]);
  const dihapus = buku
    .getWorksheet('Menu dihapus')
    .getRows(5, 500)
    .filter((r) => r.getCell(2).value === 'TG2')
    .map((r) => [3, 5, 6, 7, 8].map((k) => r.getCell(k).value));
  assert.deepEqual(dihapus, [['Uji TG Nasi', 1, 7000, 'Waiters (TG waiters)', 'Tidak sampai ke meja']]);

  assert.equal((await kasir.get('/reports/daily').buffer(true).parse(ambilBiner)).status, 200, 'tanpa tanggal = hari ini');
  assert.equal((await kasir.get('/reports/daily?tanggal=2026-02-30')).status, 400);
  assert.equal((await sebagai('waiters').get('/reports/daily')).status, 403);
});

// ------------------------------------------------------------------ pajak

test('pajak 10%: ditambahkan di atas subtotal, ikut dibagi rata; tarif dicatat di tagihan, dihitung ulang saat diatur ulang', async () => {
  await aturPajak(10);
  const { kunjungan } = await siapDitagih('TG1', [
    ['paket', 1],
    ['nasi', 1],
  ]);
  const res = await mintaTagihan(kunjungan.token, { metode_split: 'tidak_dibagi' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const t = res.body.data;
  assert.deepEqual([t.subtotal, t.pajak_persen, t.pajak, t.total, t.sisa], [57000, 10, 5700, 62700, 62700]);
  assert.equal(t.bagian[0].jumlah, 62700);
  assert.equal(t.bagian[0].pajak, undefined, 'pajak per bagian hanya untuk per menu');

  // Tarif diubah: tagihan yang sudah ada tidak berubah
  await aturPajak(5);
  const struk = (await request(app).get(`/api/v1/public/sessions/${kunjungan.token}/bill`)).body.data;
  assert.deepEqual([struk.subtotal, struk.pajak_persen, struk.pajak, struk.total], [57000, 10, 5700, 62700]);

  // Diatur ulang sebelum ada yang dibayar: dihitung ulang dengan tarif terbaru, dibagi rata dari total + pajak
  const ulang = (await mintaTagihan(kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 4 })).body.data;
  assert.deepEqual([ulang.nomor, ulang.subtotal, ulang.pajak_persen, ulang.pajak, ulang.total], [t.nomor, 57000, 5, 2850, 59850]);
  assert.deepEqual(ulang.bagian.map((b) => b.jumlah), [14964, 14962, 14962, 14962], 'sisa rupiah ke bagian pertama');

  // Bayar semua: lunas dengan total termasuk pajak
  for (const b of ulang.bagian) assert.equal((await konfirmasi(kunjungan.token, b.id)).status, 200);
  const lunas = (await request(app).get(`/api/v1/public/sessions/${kunjungan.token}/bill`)).body.data;
  assert.deepEqual([lunas.status, lunas.terbayar, lunas.sisa], ['lunas', 59850, 0]);
});

test('pajak per menu: setiap orang membayar menunya + pajak menunya, sisa pembulatan ke orang pertama', async () => {
  await aturPajak(10);
  const { kunjungan, pesanan } = await siapDitagih('TG1', [
    ['paket', 1],
    ['nasi', 1],
    ['kerupuk', 3],
  ]);
  const [paket, nasi, kerupuk] = pesanan.items;
  const res = await mintaTagihan(kunjungan.token, {
    metode_split: 'per_item',
    bagian: [
      { nama_pembayar: 'Andi', items: [{ order_item_id: paket.id, jumlah: 1 }] },
      { nama_pembayar: 'Budi', items: [{ order_item_id: nasi.id, jumlah: 1 }, { order_item_id: kerupuk.id, jumlah: 3 }] },
    ],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const t = res.body.data;
  // Subtotal 57.006, pajak 5.700,6 -> 5.701. Andi 50.000 + 5.000, Budi 7.006 + 700, sisa Rp1 ke Andi
  assert.deepEqual([t.subtotal, t.pajak, t.total], [57006, 5701, 62707]);
  assert.deepEqual(
    t.bagian.map((b) => [b.nama_pembayar, b.jumlah, b.pajak]),
    [
      ['Andi', 55001, 5001],
      ['Budi', 7706, 700],
    ],
  );
  assert.equal(t.bagian.reduce((s, b) => s + b.jumlah, 0), t.total);
});

test('pajak 0%: tanpa pajak, subtotal = total; laporan memisahkan subtotal dan pajak', async () => {
  await aturPajak(10);
  const a = await siapDitagih('TG1', [['paket', 2]]);
  const ta = (await mintaTagihan(a.kunjungan.token, { metode_split: 'tidak_dibagi' })).body.data;
  await aturPajak(0);
  const b = await siapDitagih('TG2', [['nasi', 1]]);
  const tb = (await mintaTagihan(b.kunjungan.token, { metode_split: 'tidak_dibagi' })).body.data;
  assert.deepEqual([tb.subtotal, tb.pajak_persen, tb.pajak, tb.total], [7000, 0, 0, 7000]);

  const res = await kasir.get(`/reports/daily?tanggal=${hariIniWib()}`).buffer(true).parse(ambilBiner);
  const buku = new ExcelJS.Workbook();
  await buku.xlsx.load(res.body);
  const baris = (nomor) => buku.getWorksheet('Tagihan').getRows(5, 500).find((r) => r.getCell(1).value === nomor);
  assert.deepEqual([6, 7, 8].map((k) => baris(ta.nomor).getCell(k).value), [100000, 10000, 110000]);
  assert.deepEqual([6, 7, 8].map((k) => baris(tb.nomor).getCell(k).value), [7000, 0, 7000]);
  const ringkasan = Object.fromEntries(
    buku.getWorksheet('Ringkasan').getRows(5, 50).map((r) => [r.getCell(1).value, r.getCell(2).value]),
  );
  assert.equal(ringkasan['Total tagihan dibuat'] - ringkasan['Pajak (tagihan dibuat)'], ringkasan['Subtotal menu (tagihan dibuat)']);
  assert.ok(ringkasan['Pajak (tagihan dibuat)'] >= 10000);
});

test('pengaturan pajak: manager bisa mengubah 0-25 persen, bilangan bulat', async () => {
  const manager = sebagai('manager');
  assert.equal((await manager.patch(`/settings/${KUNCI_PAJAK}`, { nilai: 11 })).status, 200);
  assert.equal((await db('settings').where({ kunci: KUNCI_PAJAK }).first()).nilai, 11);
  for (const nilai of [-1, 26, 10.5, '10']) {
    assert.equal((await manager.patch(`/settings/${KUNCI_PAJAK}`, { nilai })).status, 400, JSON.stringify(nilai));
  }
  assert.equal((await kasir.patch(`/settings/${KUNCI_PAJAK}`, { nilai: 5 })).status, 403);
});

// ------------------------------------------------------------------ bersamaan

test('bersamaan: dua bagian terakhir dibayar pada saat yang sama, tagihan tetap lunas dengan benar', async () => {
  const a = await siapDitagih('TG1', [['paket', 3]]);
  const t = (await mintaTagihan(a.kunjungan.token, { metode_split: 'bagi_rata', jumlah_bagian: 3 })).body.data;
  await konfirmasi(a.kunjungan.token, t.bagian[0].id);

  const [dua, tiga] = await Promise.all([
    konfirmasi(a.kunjungan.token, t.bagian[1].id),
    kasir.patch(`/payments/${t.bagian[2].id}/pay`, { metode: 'tunai_kasir' }),
  ]);
  assert.deepEqual([dua.status, tiga.status], [200, 200]);
  const akhir = await db('bills').where({ nomor: t.nomor }).first();
  assert.equal(akhir.status, 'lunas', 'bagian yang selesai terakhir menutup tagihan');
  assert.ok(akhir.waktu_lunas);
  const status = await db('payments').where({ bill_id: akhir.id }).whereNot('status', 'dibatalkan').pluck('status');
  assert.deepEqual(status, ['berhasil', 'berhasil', 'berhasil']);
});

test('bersamaan: dua meja minta tagihan pada saat yang sama, nomor INV tidak kembar', async () => {
  const a = await siapDitagih('TG1', [['nasi', 1]]);
  const b = await siapDitagih('TG2', [['nasi', 2]]);
  const c = await siapDitagih('TG3', [['nasi', 3]]);
  const hasil = await Promise.all(
    [a, b, c].map((x) => mintaTagihan(x.kunjungan.token, { metode_split: 'tidak_dibagi' })),
  );
  assert.deepEqual(
    hasil.map((r) => r.status),
    [201, 201, 201],
  );
  const nomor = hasil.map((r) => r.body.data.nomor);
  assert.equal(new Set(nomor).size, 3, nomor.join(', '));
});
