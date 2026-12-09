/**
 * Tes dashboard antrean penerima tamu (kontrak API kelompok B dan C):
 *   GET/POST /queue, PATCH /queue/:id/status, pengecek "lewati antrean",
 *   GET /tables, GET /tables/suggest, POST /sessions
 *
 * Meja asli di database disembunyikan sementara (aktif = false) supaya saran meja bisa diuji pasti,
 * lalu dikembalikan di akhir. Data uji: meja UJ.., nomor HP 62899911..., booking BK-UJ.., akun st_...
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9'; // layanan AI "mati": estimasi memakai cadangan

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { PENGATURAN } = await import('../src/db/seeds/02_settings.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { lewatiAntreanKedaluwarsa } = await import('../src/services/antrean.service.js');

const app = createApp();
const tiket = {};
const idUser = {};
const meja = {}; // nomor -> id
let simpananPengaturan = [];
let mejaAsliAktif = [];

const PREFIX_HP = '62899911';
let urutHp = 0;
const hpBaru = () => {
  urutHp += 1;
  return `0899911${String(urutHp).padStart(6, '0')}`;
};

const MEJA_UJI = [
  { nomor: 'UJ01', area: 'indoor', kapasitas: 4 },
  { nomor: 'UJ02', area: 'indoor', kapasitas: 4 },
  { nomor: 'UJ03', area: 'indoor', kapasitas: 6 },
  { nomor: 'UJ11', area: 'saung', kapasitas: 4 },
  { nomor: 'UJ12', area: 'saung', kapasitas: 6 },
  { nomor: 'UJ13', area: 'saung', kapasitas: 6 },
];

const hapusDataUji = async () => {
  const idMejaUji = db('tables').where('nomor', 'like', 'UJ%').select('id');
  await db('dining_sessions').whereIn('table_id', idMejaUji).del();
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('bookings').where('kode', 'like', 'BK-UJ%').del();
  await db('tables').where('nomor', 'like', 'UJ%').update({ gabung_dengan: null, status: 'kosong' });
  await db('tables').where('nomor', 'like', 'UJ%').del();
  await db('users').where('username', 'like', 'st\\_%').del();
};

/** Semua meja uji kembali kosong, kunjungan uji dihapus */
const kosongkanMeja = async () => {
  const idMejaUji = db('tables').where('nomor', 'like', 'UJ%').select('id');
  await db('dining_sessions').whereIn('table_id', idMejaUji).del();
  await db('tables').where('nomor', 'like', 'UJ%').update({ gabung_dengan: null, status: 'kosong' });
};

before(async () => {
  await hapusDataUji();
  simpananPengaturan = await db('settings').select('*');
  mejaAsliAktif = await db('tables').where({ aktif: true }).pluck('id');
  if (mejaAsliAktif.length > 0) await db('tables').whereIn('id', mejaAsliAktif).update({ aktif: false });

  const akun = await db('users')
    .insert(
      ['penerima_tamu', 'waiters', 'dapur', 'manager'].map((peran) => ({
        nama: `ST ${peran}`,
        username: `st_${peran}`,
        password_hash: 'x',
        peran,
      })),
    )
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) {
    idUser[peran] = id;
    tiket[peran] = jwt.sign({ peran, mfa: true }, env.jwtSecret, { subject: String(id), expiresIn: '1h' });
  }

  const baris = await db('tables')
    .insert(MEJA_UJI.map((m, i) => ({ ...m, qr_token: `ujqrmeja${String(i).padStart(10, '0')}` })))
    .returning(['id', 'nomor']);
  for (const { id, nomor } of baris) meja[nomor] = id;
});

beforeEach(async () => {
  await db('settings').del();
  await db('settings').insert(
    PENGATURAN.map((p) => ({
      ...p,
      nilai: JSON.stringify({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '23:59' }[p.kunci] ?? p.nilai),
    })),
  );
  resetBatasPermintaan();
  await kosongkanMeja();
});

after(async () => {
  await hapusDataUji();
  if (mejaAsliAktif.length > 0) await db('tables').whereIn('id', mejaAsliAktif).update({ aktif: true });
  await db('settings').del();
  if (simpananPengaturan.length > 0) {
    await db('settings').insert(simpananPengaturan.map((b) => ({ ...b, nilai: JSON.stringify(b.nilai) })));
  }
  await db.destroy();
});

const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const penerima = sebagai('penerima_tamu');

const tambah = (ubahan = {}) => penerima.post('/queue', { nama: 'Uji Staf', no_hp: hpBaru(), jumlah_orang: 4, ...ubahan });
const ubahStatus = (id, status) => penerima.patch(`/queue/${id}/status`, { status });
const dudukkan = (body) => penerima.post('/sessions', body);

let urutBooking = 0;
const buatBooking = async (ubahan = {}) => {
  urutBooking += 1;
  const [b] = await db('bookings')
    .insert({
      kode: `BK-UJ${String(urutBooking).padStart(2, '0')}`,
      token: `ujbooking${String(urutBooking).padStart(10, '0')}`,
      nama: `Tamu Booking ${urutBooking}`,
      no_hp: `62899911${String(900000 + urutBooking)}`,
      jumlah_orang: 5,
      waktu_booking: db.fn.now(),
      ...ubahan,
    })
    .returning('*');
  return b;
};

// ===== Akses =====

test('akses: tanpa login 401, waiters boleh /queue, /sessions, dan saran meja, dapur 403, manager boleh', async () => {
  assert.equal((await request(app).get('/api/v1/queue')).status, 401);
  assert.equal((await sebagai('waiters').get('/queue')).status, 200, 'waiters ikut mengurus antrean (30 Nov)');
  assert.equal((await sebagai('dapur').get('/queue')).status, 403);
  // Waiters ikut mendudukkan tamu (30 Nov): lolos hak akses, lalu 400 karena body kosong
  assert.equal((await sebagai('waiters').post('/sessions', {})).status, 400);
  assert.equal((await sebagai('dapur').post('/sessions', { table_ids: [1], jumlah_orang: 2 })).status, 403);
  assert.equal((await sebagai('waiters').get('/tables/suggest?jumlah_orang=2')).status, 200);
  assert.equal((await sebagai('dapur').get('/tables/suggest?jumlah_orang=2')).status, 403);
  assert.equal((await sebagai('waiters').get('/tables')).status, 200);
  assert.equal((await sebagai('manager').get('/queue')).status, 200);
});

// ===== Tambah antrean manual =====

test('tambah manual: 201, didaftarkan_oleh terisi, tanpa batas 429', async () => {
  for (let i = 0; i < 7; i += 1) assert.equal((await tambah()).status, 201);

  const res = await tambah({ nama: 'Pak Hendra', jumlah_orang: 9 });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.sumber, 'walk_in');
  assert.ok(Number.isInteger(res.body.data.id));
  const baris = await db('queue_entries').where({ id: res.body.data.id }).first();
  assert.equal(baris.didaftarkan_oleh, idUser.penerima_tamu);
  assert.equal(baris.nama, 'Pak Hendra');
});

test('tambah manual: validasi sama dengan pelanggan, nomor ganda ditolak', async () => {
  const salah = await tambah({ no_hp: '12345', jumlah_orang: 0 });
  assert.equal(salah.status, 400);
  const field = salah.body.errors.map((e) => e.field).sort();
  assert.deepEqual(field, ['jumlah_orang', 'no_hp']);

  const no = hpBaru();
  const pertama = await tambah({ no_hp: no });
  const kedua = await tambah({ no_hp: no });
  assert.equal(kedua.status, 409);
  assert.equal(kedua.body.message, `Nomor ini masih punya antrean aktif (${pertama.body.data.nomor})`);
});

test('tamu booking: data dari booking, sumber booking, booking jadi hadir, tidak bisa masuk dua kali', async () => {
  const booking = await buatBooking();
  const res = await penerima.post('/queue', { booking_id: booking.id });

  assert.equal(res.status, 201);
  assert.equal(res.body.data.sumber, 'booking');
  assert.equal(res.body.data.nama, booking.nama);
  assert.equal(res.body.data.jumlah_orang, 5);
  const b = await db('bookings').where({ id: booking.id }).first();
  assert.equal(b.status, 'hadir');
  assert.ok(b.waktu_hadir);

  const lagi = await penerima.post('/queue', { booking_id: booking.id });
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Booking ini sudah tidak aktif');

  // booking_id bersama nama -> 400; booking tidak ada -> 404; batal otomatis -> 409
  assert.equal((await penerima.post('/queue', { booking_id: booking.id, nama: 'X' })).status, 400);
  assert.equal((await penerima.post('/queue', { booking_id: 999999999 })).status, 404);
  const telat = await buatBooking({ status: 'batal_otomatis', waktu_batal: db.fn.now() });
  const resTelat = await penerima.post('/queue', { booking_id: telat.id });
  assert.equal(resTelat.status, 409);
  assert.equal(resTelat.body.message, 'Booking sudah dibatalkan otomatis karena terlambat');
});

// ===== GET /queue =====

test('GET /queue: walk-in didahulukan dari booking walau booking daftar lebih dulu', async () => {
  const booking = (await penerima.post('/queue', { booking_id: (await buatBooking()).id })).body.data;
  const walkIn = (await tambah()).body.data;

  const res = await penerima.get('/queue');
  assert.equal(res.status, 200);
  const item = (id) => res.body.data.items.find((i) => i.id === id);
  assert.ok(item(walkIn.id).posisi < item(booking.id).posisi);

  // Posisi semua yang menunggu berurutan 1..n tanpa lubang, dan semua walk-in di depan semua booking
  const menunggu = res.body.data.items.filter((i) => i.status === 'menunggu');
  assert.deepEqual(
    menunggu.map((i) => i.posisi),
    menunggu.map((_, n) => n + 1),
  );
  const posisiBookingPertama = Math.min(...menunggu.filter((i) => i.sumber === 'booking').map((i) => i.posisi));
  const posisiWalkInTerakhir = Math.max(...menunggu.filter((i) => i.sumber === 'walk_in').map((i) => i.posisi));
  assert.ok(posisiWalkInTerakhir < posisiBookingPertama);
});

test('GET /queue: bentuk item sesuai kontrak, token tidak pernah dikirim, ringkasan cocok', async () => {
  const a = (await tambah({ nama: 'Sari', jumlah_orang: 2 })).body.data;
  await ubahStatus(a.id, 'dipanggil');
  await tambah({ jumlah_orang: 3 });

  const { items, ringkasan } = (await penerima.get('/queue')).body.data;
  const dipanggil = items.find((i) => i.id === a.id);
  assert.equal(items[0].status, 'dipanggil', 'yang dipanggil tampil paling atas');
  assert.equal(dipanggil.posisi, null);
  assert.ok(dipanggil.sisa_detik_toleransi > 290 && dipanggil.sisa_detik_toleransi <= 300);
  assert.match(dipanggil.no_hp, /^62899911\d{6}$/);
  assert.equal(
    dipanggil.link_wa_pelanggan,
    `https://wa.me/${dipanggil.no_hp}?text=Halo%20Sari%2C%20antrean%20${dipanggil.nomor}%20silakan%20masuk`,
  );
  assert.ok(items.every((i) => !('token' in i)));

  const menunggu = items.filter((i) => i.status === 'menunggu');
  assert.ok(menunggu.every((i) => Number.isInteger(i.menunggu_menit)));
  assert.equal(ringkasan.menunggu, menunggu.length);
  assert.equal(ringkasan.dipanggil, items.filter((i) => i.status === 'dipanggil').length);
  assert.equal(ringkasan.total_orang_menunggu, menunggu.reduce((s, i) => s + i.jumlah_orang, 0));
});

test('GET /queue?status=semua&tanggal=: riwayat termasuk yang batal, dibagi per halaman', async () => {
  const a = (await tambah()).body.data;
  await ubahStatus(a.id, 'batal');
  const tanggal = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

  const res = await penerima.get(`/queue?status=semua&tanggal=${tanggal}&limit=100`);
  assert.equal(res.status, 200);
  assert.ok(res.body.data.items.some((i) => i.id === a.id && i.status === 'batal'));
  assert.equal(res.body.data.meta.limit, 100);
  assert.equal((await penerima.get('/queue?status=semua')).status, 400, 'tanggal wajib untuk riwayat');
});

// ===== PATCH status =====

test('ubah status: panggil -> batal panggil -> panggil -> tidak hadir; transisi lain ditolak', async () => {
  const a = (await tambah()).body.data;

  const panggil = await ubahStatus(a.id, 'dipanggil');
  assert.equal(panggil.status, 200);
  assert.equal(panggil.body.data.status, 'dipanggil');
  assert.ok(panggil.body.data.waktu_dipanggil);

  const batalPanggil = await ubahStatus(a.id, 'menunggu');
  assert.equal(batalPanggil.body.data.status, 'menunggu');
  assert.equal(batalPanggil.body.data.waktu_dipanggil, null);

  assert.equal((await ubahStatus(a.id, 'dipanggil')).status, 200);
  const lewati = await ubahStatus(a.id, 'dilewati');
  assert.equal(lewati.body.data.status, 'dilewati');
  assert.ok((await db('queue_entries').where({ id: a.id }).first()).waktu_selesai);

  // dilewati bersifat final
  const lagi = await ubahStatus(a.id, 'dipanggil');
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Status tidak bisa diubah dari dilewati ke dipanggil');

  const b = (await tambah()).body.data;
  assert.equal((await ubahStatus(b.id, 'dilewati')).status, 409, 'menunggu tidak bisa langsung dilewati');
  assert.equal((await ubahStatus(b.id, 'duduk')).status, 400, 'duduk hanya lewat POST /sessions');
  assert.equal((await ubahStatus(b.id, 'hadir_sebagian')).status, 400);
  assert.equal((await ubahStatus(999999999, 'dipanggil')).status, 404);
});

// ===== Pengecek berkala =====

test('pengecek: dipanggil lebih dari 5 menit otomatis dilewati, yang belum 5 menit tidak', async () => {
  const lama = (await tambah()).body.data;
  const baru = (await tambah()).body.data;
  await ubahStatus(lama.id, 'dipanggil');
  await ubahStatus(baru.id, 'dipanggil');
  await db('queue_entries').where({ id: lama.id }).update({ waktu_dipanggil: db.raw("now() - interval '6 minutes'") });
  await db('queue_entries').where({ id: baru.id }).update({ waktu_dipanggil: db.raw("now() - interval '4 minutes'") });

  const dilewati = await lewatiAntreanKedaluwarsa();
  assert.ok(dilewati.some((e) => e.id === lama.id));
  assert.ok(!dilewati.some((e) => e.id === baru.id));

  const barisLama = await db('queue_entries').where({ id: lama.id }).first();
  assert.equal(barisLama.status, 'dilewati');
  assert.ok(barisLama.waktu_selesai);
  assert.equal((await db('queue_entries').where({ id: baru.id }).first()).status, 'dipanggil');
});

test('pengecek: mengikuti settings antrean.toleransi_panggil_menit', async () => {
  await db('settings').where({ kunci: 'antrean.toleransi_panggil_menit' }).update({ nilai: JSON.stringify(10) });
  const a = (await tambah()).body.data;
  await ubahStatus(a.id, 'dipanggil');
  await db('queue_entries').where({ id: a.id }).update({ waktu_dipanggil: db.raw("now() - interval '6 minutes'") });

  await lewatiAntreanKedaluwarsa();
  assert.equal((await db('queue_entries').where({ id: a.id }).first()).status, 'dipanggil');
});

// ===== Saran meja =====

test('saran meja: terkecil yang muat, gabung meja di satu area, waiting list kalau tidak muat', async () => {
  const saran = async (query) => (await penerima.get(`/tables/suggest?${query}`)).body.data;

  assert.deepEqual(await saran('jumlah_orang=3'), {
    tipe: 'satu_meja',
    meja: [{ id: meja.UJ01, nomor: 'UJ01', kapasitas: 4, area: 'indoor' }],
  });
  assert.equal((await saran('jumlah_orang=5')).meja[0].nomor, 'UJ03');
  assert.equal((await saran('jumlah_orang=3&area=saung')).meja[0].nomor, 'UJ11');

  const sepuluh = await saran('jumlah_orang=10');
  assert.equal(sepuluh.tipe, 'gabung_meja');
  assert.equal(sepuluh.meja.length, 2);
  assert.equal(sepuluh.total_kursi, 10, 'tidak membuang kursi: 6 + 4, bukan 6 + 6');
  assert.equal(new Set(sepuluh.meja.map((m) => m.area)).size, 1);

  const tigaPuluh = await saran('jumlah_orang=30');
  assert.deepEqual(tigaPuluh, {
    tipe: 'waiting_list',
    meja: [],
    pesan: 'Tidak ada meja yang muat, daftarkan ke waiting list',
  });

  assert.equal((await penerima.get('/tables/suggest')).status, 400);
});

// ===== Mendudukkan =====

test('hadir: POST /sessions -> antrean duduk, meja terisi, GET /tables menunjukkan kunjungannya', async () => {
  const a = (await tambah({ jumlah_orang: 4 })).body.data;
  await ubahStatus(a.id, 'dipanggil');

  const res = await dudukkan({ table_ids: [meja.UJ01], jumlah_orang: 4, queue_entry_id: a.id });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.data.meja, [{ id: meja.UJ01, nomor: 'UJ01' }]);
  assert.equal(res.body.data.status, 'aktif');
  assert.equal(res.body.data.link_kunjungan, `/kunjungan/${res.body.data.token}`);
  // PIN kunjungan untuk disampaikan penerima tamu (dipakai HP yang scan QR meja)
  assert.match(res.body.data.pin, /^\d{4}$/);
  assert.equal(res.body.data.pin, (await db('dining_sessions').where({ id: res.body.data.id }).first('pin')).pin);

  const antrean = await db('queue_entries').where({ id: a.id }).first();
  assert.equal(antrean.status, 'duduk');
  assert.ok(antrean.waktu_duduk);

  const { items, ringkasan } = (await penerima.get('/tables')).body.data;
  const uj01 = items.find((m) => m.id === meja.UJ01);
  assert.equal(uj01.status, 'terisi');
  assert.equal(uj01.dining_session_id, res.body.data.id);
  assert.ok(!('qr_token' in uj01));
  assert.equal(ringkasan.terisi, 1);
  assert.equal(ringkasan.total, MEJA_UJI.length);
});

test('hadir sebagian: jumlah lebih sedikit -> hadir_sebagian, lalu sisanya datang -> duduk', async () => {
  const a = (await tambah({ jumlah_orang: 6 })).body.data;
  await ubahStatus(a.id, 'dipanggil');

  const res = await dudukkan({ table_ids: [meja.UJ03], jumlah_orang: 4, queue_entry_id: a.id });
  assert.equal(res.status, 201);
  let baris = await db('queue_entries').where({ id: a.id }).first();
  assert.equal(baris.status, 'hadir_sebagian');
  assert.equal(baris.jumlah_hadir, 4);

  const itemDashboard = (await penerima.get('/queue')).body.data.items.find((i) => i.id === a.id);
  assert.equal(itemDashboard.status, 'hadir_sebagian');
  assert.equal(itemDashboard.jumlah_hadir, 4);

  assert.equal((await ubahStatus(a.id, 'duduk')).status, 200);
  baris = await db('queue_entries').where({ id: a.id }).first();
  assert.equal(baris.status, 'duduk');
});

test('gabung meja: meja tambahan menunjuk meja utama; beda area ditolak', async () => {
  const a = (await tambah({ jumlah_orang: 10 })).body.data;
  await ubahStatus(a.id, 'dipanggil');

  const beda = await dudukkan({ table_ids: [meja.UJ03, meja.UJ12], jumlah_orang: 10, queue_entry_id: a.id });
  assert.equal(beda.status, 409);
  assert.equal(beda.body.message, 'Meja yang digabung harus di area yang sama');

  const res = await dudukkan({ table_ids: [meja.UJ03, meja.UJ01], jumlah_orang: 10, queue_entry_id: a.id });
  assert.equal(res.status, 201);
  const tambahan = await db('tables').where({ id: meja.UJ01 }).first();
  assert.equal(tambahan.status, 'terisi');
  assert.equal(tambahan.gabung_dengan, meja.UJ03);
  const { items } = (await penerima.get('/tables')).body.data;
  assert.equal(items.find((m) => m.id === meja.UJ01).dining_session_id, res.body.data.id);
});

test('gabung meja lebih dari 4 (revisi 7 Des): saran dan pilihan manual sampai 10 meja, 11 ditolak', async () => {
  // 6 meja indoor 4 kursi tambahan, hanya untuk tes ini: indoor jadi 9 meja (34 kursi)
  const tambahan = await db('tables')
    .insert(
      Array.from({ length: 6 }, (_, i) => ({
        nomor: `UJ2${i}`,
        area: 'indoor',
        kapasitas: 4,
        qr_token: `ujqrtambah${String(i).padStart(8, '0')}`,
      })),
    )
    .returning(['id', 'nomor']);
  const idTambahan = tambahan.map((m) => m.id);
  try {
    // Saran: rombongan 20 di indoor butuh 5 meja (6 + 4 + 4 + 4 + 4), dulu ditolak karena maks 4
    const saran = (await penerima.get('/tables/suggest?jumlah_orang=20&area=indoor')).body.data;
    assert.equal(saran.tipe, 'gabung_meja');
    assert.equal(saran.meja.length, 5);
    assert.ok(saran.total_kursi >= 20);
    // Rombongan kecil tetap satu meja: batas baru tidak mengubah saran yang ada
    assert.equal((await penerima.get('/tables/suggest?jumlah_orang=3')).body.data.tipe, 'satu_meja');

    // Pilihan manual 6 meja (bukan saran) diterima; meja pertama = meja utama
    const enam = [meja.UJ01, ...idTambahan.slice(0, 5)];
    const res = await dudukkan({ table_ids: enam, jumlah_orang: 20 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.meja.length, 6);
    const anak = await db('tables').whereIn('id', enam.slice(1)).pluck('gabung_dengan');
    assert.ok(anak.every((g) => g === meja.UJ01));

    const sebelas = [meja.UJ02, meja.UJ03, ...idTambahan, 999998, 999997, 999996];
    const tolak = await dudukkan({ table_ids: sebelas, jumlah_orang: 20 });
    assert.equal(tolak.status, 400);
    assert.ok(tolak.body.errors.some((e) => e.field === 'table_ids'));
  } finally {
    await db('dining_sessions').whereIn('table_id', [meja.UJ01, ...idTambahan]).del();
    await db('tables').whereIn('id', idTambahan).update({ gabung_dengan: null, status: 'kosong' });
    await db('tables').whereIn('id', idTambahan).del();
  }
});

test('mendudukkan ditolak: meja terisi, antrean belum dipanggil, meja tidak ada, antrean+booking bersamaan', async () => {
  const a = (await tambah({ jumlah_orang: 2 })).body.data;
  const b = (await tambah({ jumlah_orang: 2 })).body.data;
  await ubahStatus(a.id, 'dipanggil');
  assert.equal((await dudukkan({ table_ids: [meja.UJ02], jumlah_orang: 2, queue_entry_id: a.id })).status, 201);

  await ubahStatus(b.id, 'dipanggil');
  const penuh = await dudukkan({ table_ids: [meja.UJ02], jumlah_orang: 2, queue_entry_id: b.id });
  assert.equal(penuh.status, 409);
  assert.equal(penuh.body.message, 'Meja UJ02 sedang dipakai');

  const c = (await tambah({ jumlah_orang: 2 })).body.data;
  const belum = await dudukkan({ table_ids: [meja.UJ11], jumlah_orang: 2, queue_entry_id: c.id });
  assert.equal(belum.status, 409);
  assert.equal(belum.body.message, 'Antrean ini tidak bisa didudukkan');

  assert.equal((await dudukkan({ table_ids: [999999999], jumlah_orang: 2 })).status, 404);
  assert.equal(
    (await dudukkan({ table_ids: [meja.UJ11], jumlah_orang: 2, queue_entry_id: c.id, booking_id: 1 })).status,
    400,
  );
});

test('dua penerima tamu mendudukkan ke meja yang sama bersamaan: hanya satu berhasil', async () => {
  const a = (await tambah({ jumlah_orang: 2 })).body.data;
  const b = (await tambah({ jumlah_orang: 2 })).body.data;
  await ubahStatus(a.id, 'dipanggil');
  await ubahStatus(b.id, 'dipanggil');

  const hasil = await Promise.all([
    dudukkan({ table_ids: [meja.UJ12], jumlah_orang: 2, queue_entry_id: a.id }),
    dudukkan({ table_ids: [meja.UJ12], jumlah_orang: 2, queue_entry_id: b.id }),
  ]);
  assert.deepEqual(hasil.map((r) => r.status).sort(), [201, 409]);
  const aktif = await db('dining_sessions').where({ table_id: meja.UJ12, status: 'aktif' }).count('* as n');
  assert.equal(aktif[0].n, 1);
});
