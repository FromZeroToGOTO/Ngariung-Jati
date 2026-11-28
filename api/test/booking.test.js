/**
 * Tes booking online (kontrak API kelompok D):
 *   aturan tanggal (hari biasa, libur nasional, 14 hari, 6 jam), slot 30 menit, kuota per hari (termasuk
 *   booking bersamaan), satu nomor HP satu booking per hari, halaman pelanggan, sisi penerima tamu,
 *   batal otomatis 15 menit, dan kedatangan lewat POST /queue / POST /sessions.
 *
 * Data uji: nomor HP 62899955..., meja UB01, akun sb_...
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9'; // layanan AI "mati": estimasi antrean memakai cadangan

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { PENGATURAN } = await import('../src/db/seeds/02_settings.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const booking = await import('../src/services/booking.service.js');

const app = createApp();
const tiket = {};
let idMeja;
let simpananPengaturan = [];

const PREFIX_HP = '62899955';
let urutHp = 0;
const hpBaru = () => {
  urutHp += 1;
  return `0899955${String(urutHp).padStart(6, '0')}`;
};

const PENGATURAN_UJI = { 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '23:59' };
const pasangPengaturan = async (ubahan = {}) => {
  await db('settings').del();
  await db('settings').insert(
    PENGATURAN.map((p) => ({ ...p, nilai: JSON.stringify({ ...PENGATURAN_UJI, ...ubahan }[p.kunci] ?? p.nilai) })),
  );
};

const hapusDataUji = async () => {
  const idBooking = db('bookings').where('no_hp', 'like', `${PREFIX_HP}%`).select('id');
  const idKunjungan = db('dining_sessions').whereIn('booking_id', idBooking).select('id');
  await db('dining_session_tables').whereIn('dining_session_id', idKunjungan).del();
  await db('dining_sessions').whereIn('booking_id', idBooking).del();
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('bookings').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('tables').where({ nomor: 'UB01' }).update({ status: 'kosong', gabung_dengan: null });
};

before(async () => {
  await hapusDataUji();
  await db('tables').where({ nomor: 'UB01' }).del();
  await db('users').where('username', 'like', 'sb\\_%').del();
  simpananPengaturan = await db('settings').select('*');

  const akun = await db('users')
    .insert(
      ['penerima_tamu', 'waiters', 'manager'].map((peran) => ({
        nama: `SB ${peran}`,
        username: `sb_${peran}`,
        password_hash: 'x',
        peran,
      })),
    )
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) {
    tiket[peran] = jwt.sign({ peran }, env.jwtSecret, { subject: String(id), expiresIn: '1h' });
  }
  [{ id: idMeja }] = await db('tables')
    .insert({ nomor: 'UB01', area: 'indoor', kapasitas: 6, qr_token: 'ubqrmeja0000000001' })
    .returning('id');
});

beforeEach(async () => {
  await hapusDataUji();
  await pasangPengaturan();
  resetBatasPermintaan();
});

after(async () => {
  await hapusDataUji();
  await db('tables').where({ nomor: 'UB01' }).del();
  await db('users').where('username', 'like', 'sb\\_%').del();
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
const publik = {
  get: (url) => request(app).get(`/api/v1${url}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).send(body),
  patch: (url) => request(app).patch(`/api/v1${url}`),
};

/** Hari kerja bukan libur, `mulai` hari atau lebih dari sekarang (dalam batas 14 hari) */
const pengaturanBawaan = Object.fromEntries(PENGATURAN.map((p) => [p.kunci, p.nilai]));
const hariKerja = (mulai = 2, lewati = 0) => {
  let ditemukan = 0;
  for (let i = mulai; i <= 14; i += 1) {
    const t = booking.tanggalWib(new Date(Date.now() + i * 86_400_000));
    if (!booking.alasanTanggalDitolak(t, pengaturanBawaan)) {
      if (ditemukan === lewati) return t;
      ditemukan += 1;
    }
  }
  throw new Error('Tidak ada hari kerja dalam 14 hari');
};
const hariLibur = () => {
  for (let i = 1; i <= 14; i += 1) {
    const t = booking.tanggalWib(new Date(Date.now() + i * 86_400_000));
    const hari = new Date(`${t}T12:00:00Z`).getUTCDay();
    if (hari === 6) return t; // Sabtu
  }
  throw new Error('Tidak ada Sabtu');
};

const dataBooking = (ubahan = {}) => ({
  nama: 'Rina Uji',
  no_hp: hpBaru(),
  jumlah_orang: 6,
  tanggal: hariKerja(),
  jam: '12:30',
  catatan: 'Minta saung kalau bisa',
  ...ubahan,
});

/** Booking langsung di database (untuk keadaan yang tidak bisa dibuat lewat API, misalnya sudah lewat jamnya) */
let urutKode = 0;
const sisipkanBooking = async (waktu, ubahan = {}) => {
  urutKode += 1;
  const [b] = await db('bookings')
    .insert({
      kode: `BK-UB${String(urutKode).padStart(3, '0')}`.slice(0, 10),
      token: `ubbookingtoken${String(urutKode).padStart(6, '0')}`,
      nama: 'Tamu Booking Uji',
      no_hp: `${PREFIX_HP}${String(800000 + urutKode)}`,
      jumlah_orang: 4,
      waktu_booking: waktu,
      ...ubahan,
    })
    .returning('*');
  return b;
};

// ---------- Aturan tanggal (waktu "sekarang" ditetapkan supaya hasilnya pasti) ----------

test('aturan tanggal: weekend, libur nasional, lewat, lebih dari 14 hari ditolak; hari kerja boleh', () => {
  const p = pengaturanBawaan;
  const senin = new Date('2026-12-21T03:00:00Z'); // Senin 21 Des 2026, 10.00 WIB
  assert.equal(booking.alasanTanggalDitolak('2026-12-22', p, senin), null); // Selasa
  assert.equal(booking.alasanTanggalDitolak('2026-12-26', p, senin), 'Booking hanya untuk hari biasa (Senin–Jumat)');
  assert.equal(booking.alasanTanggalDitolak('2026-12-27', p, senin), 'Booking hanya untuk hari biasa (Senin–Jumat)');
  assert.equal(booking.alasanTanggalDitolak('2026-12-25', p, senin), 'Tanggal ini hari libur nasional'); // Natal, Jumat
  assert.equal(booking.alasanTanggalDitolak('2026-12-18', p, senin), 'Tanggal sudah lewat');
  assert.equal(booking.alasanTanggalDitolak('2027-01-04', p, senin), null); // tepat 14 hari
  assert.equal(booking.alasanTanggalDitolak('2027-01-05', p, senin), 'Booking paling jauh 14 hari ke depan');

  // Idul Fitri 2026 (Jumat 20 Maret) dan 17 Agustus 2026 (Senin)
  assert.equal(booking.alasanTanggalDitolak('2026-03-20', p, new Date('2026-03-16T03:00:00Z')), 'Tanggal ini hari libur nasional');
  assert.equal(booking.alasanTanggalDitolak('2026-08-17', p, new Date('2026-08-10T03:00:00Z')), 'Tanggal ini hari libur nasional');
  assert.equal(booking.adalahLiburNasional('2026-08-18'), false);
});

test('slot: tiap 30 menit 09:00-17:00; slot kurang dari 6 jam dari sekarang tidak tersedia', async () => {
  const tanggal = hariKerja();
  const res = await publik.get(`/public/bookings/slots?tanggal=${tanggal}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.bisa_booking, true);
  assert.equal(res.body.data.sisa_kuota, 10);
  const jam = res.body.data.slots.map((s) => s.jam);
  assert.equal(jam.length, 17);
  assert.equal(jam[0], '09:00');
  assert.equal(jam[1], '09:30');
  assert.equal(jam.at(-1), '17:00');
  assert.ok(res.body.data.slots.every((s) => s.tersedia));

  // "Sekarang" pukul 08.00 WIB di tanggal itu: slot sebelum 14.00 tidak tersedia
  const pagi = booking.waktuWib(tanggal, '08:00');
  const hasil = await booking.lihatSlot(tanggal, pagi);
  const tersedia = hasil.slots.filter((s) => s.tersedia).map((s) => s.jam);
  assert.equal(tersedia[0], '14:00');
  assert.equal(hasil.slots.find((s) => s.jam === '13:30').tersedia, false);

  // Sore hari: semua slot kurang dari 6 jam -> tidak bisa booking, alasan jelas
  const sore = await booking.lihatSlot(tanggal, booking.waktuWib(tanggal, '12:00'));
  assert.equal(sore.bisa_booking, false);
  assert.equal(sore.alasan, 'Booking paling lambat 6 jam sebelumnya');

  const sabtu = await publik.get(`/public/bookings/slots?tanggal=${hariLibur()}`);
  assert.deepEqual(sabtu.body.data, {
    tanggal: hariLibur(),
    bisa_booking: false,
    alasan: 'Booking hanya untuk hari biasa (Senin–Jumat)',
    sisa_kuota: 0,
    slots: [],
  });
  assert.equal((await publik.get('/public/bookings/slots?tanggal=30-11-2026')).status, 400);
  assert.equal((await publik.get('/public/bookings/slots')).status, 400);
});

test('booking pelanggan: 201 sesuai kontrak, tanpa DP, nomor HP dirapikan, tercatat booking online', async () => {
  const data = dataBooking({ no_hp: '0899-955 777 001' });
  const res = await publik.post('/public/bookings', data);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const b = res.body.data;
  assert.deepEqual(Object.keys(b).sort(), [
    'batas_hadir',
    'jumlah_orang',
    'kode',
    'link_booking',
    'link_wa_outlet',
    'nama',
    'status',
    'token',
    'waktu_booking',
  ]);
  assert.match(b.kode, /^BK-[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(b.status, 'aktif');
  assert.equal(new Date(b.waktu_booking).toISOString(), booking.waktuWib(data.tanggal, '12:30').toISOString());
  assert.equal(new Date(b.batas_hadir) - new Date(b.waktu_booking), 15 * 60_000);
  assert.equal(b.link_booking, `/booking/${b.token}`);
  assert.match(b.link_wa_outlet, new RegExp(`^https://wa\\.me/62\\d+\\?text=.*${b.kode}`));

  const db1 = await db('bookings').where({ kode: b.kode }).first();
  assert.equal(db1.no_hp, '62899955777001');
  assert.equal(db1.dibuat_oleh, null);
  assert.equal(db1.catatan, 'Minta saung kalau bisa');
});

test('booking pelanggan ditolak: weekend, jam bukan slot, kurang dari 6 jam, nomor sama di tanggal sama', async () => {
  const sabtu = await publik.post('/public/bookings', dataBooking({ tanggal: hariLibur() }));
  assert.equal(sabtu.status, 409);
  assert.equal(sabtu.body.message, 'Booking hanya untuk hari biasa (Senin–Jumat)');

  const bukanSlot = await publik.post('/public/bookings', dataBooking({ jam: '12:15' }));
  assert.equal(bukanSlot.status, 400);
  assert.equal(bukanSlot.body.errors[0].field, 'jam');
  assert.equal((await publik.post('/public/bookings', dataBooking({ jam: '18:00' }))).status, 400);
  assert.equal((await publik.post('/public/bookings', dataBooking({ no_hp: '12345' }))).status, 400);
  assert.equal((await publik.post('/public/bookings', dataBooking({ jumlah_orang: 31 }))).status, 400);

  // 6 jam: diuji lewat service dengan "sekarang" 3 jam sebelum jam booking
  const tanggal = hariKerja();
  await assert.rejects(
    booking.buatBooking(
      { ...dataBooking({ tanggal, jam: '15:00' }), no_hp: '62899955700001' },
      { sekarang: booking.waktuWib(tanggal, '12:00') },
    ),
    { statusCode: 409, message: 'Booking paling lambat 6 jam sebelumnya' },
  );
  // Staf boleh (booking lewat telepon/WA)
  const staf = await booking.buatBooking(
    { ...dataBooking({ tanggal, jam: '15:00' }), no_hp: '62899955700001' },
    { idStaf: (await db('users').where({ username: 'sb_penerima_tamu' }).first()).id, sekarang: booking.waktuWib(tanggal, '12:00') },
  );
  assert.equal(staf.sumber, 'staf');

  // Jatah 5 percobaan per perangkat sudah terpakai oleh percobaan di atas
  resetBatasPermintaan();
  const hp = hpBaru();
  const pertama = await publik.post('/public/bookings', dataBooking({ no_hp: hp }));
  assert.equal(pertama.status, 201);
  const kedua = await publik.post('/public/bookings', dataBooking({ no_hp: hp, jam: '14:00' }));
  assert.equal(kedua.status, 409);
  assert.equal(kedua.body.message, `Nomor ini sudah punya booking di tanggal tersebut (${pertama.body.data.kode})`);
  // Tanggal lain boleh
  assert.equal((await publik.post('/public/bookings', dataBooking({ no_hp: hp, tanggal: hariKerja(2, 1) }))).status, 201);
});

test('kuota per hari: booking batal tidak dihitung; booking bersamaan tidak melewati kuota', async () => {
  await pasangPengaturan({ 'booking.maks_per_hari': 2 });
  const tanggal = hariKerja();

  const b1 = await publik.post('/public/bookings', dataBooking({ tanggal }));
  const b2 = await publik.post('/public/bookings', dataBooking({ tanggal }));
  assert.equal(b2.status, 201);
  const penuh = await publik.post('/public/bookings', dataBooking({ tanggal }));
  assert.equal(penuh.status, 409);
  assert.equal(penuh.body.message, 'Kuota booking tanggal ini sudah penuh');
  const slot = await publik.get(`/public/bookings/slots?tanggal=${tanggal}`);
  assert.equal(slot.body.data.bisa_booking, false);
  assert.equal(slot.body.data.alasan, 'Kuota booking hari ini sudah penuh');

  // Dibatalkan -> kuota kembali
  assert.equal((await publik.patch(`/public/bookings/${b1.body.data.token}/cancel`)).status, 200);
  assert.equal((await publik.get(`/public/bookings/slots?tanggal=${tanggal}`)).body.data.sisa_kuota, 1);
  assert.equal((await publik.post('/public/bookings', dataBooking({ tanggal }))).status, 201);

  // 6 booking bersamaan di tanggal lain dengan kuota 2: tepat 2 yang berhasil
  const lain = hariKerja(2, 1);
  const hasil = await Promise.allSettled(
    Array.from({ length: 6 }, (_, i) =>
      booking.buatBooking({ ...dataBooking({ tanggal: lain }), no_hp: `6289995560000${i}` }),
    ),
  );
  assert.equal(hasil.filter((h) => h.status === 'fulfilled').length, 2);
  assert.ok(hasil.filter((h) => h.status === 'rejected').every((h) => h.reason.message === 'Kuota booking tanggal ini sudah penuh'));
});

test('halaman pelanggan: lihat booking (HP disamarkan), batalkan, batal kedua kali 409, token salah 404', async () => {
  const { body } = await publik.post('/public/bookings', dataBooking({ no_hp: '089995511223' }));
  const token = body.data.token;

  const lihat = await publik.get(`/public/bookings/${token}`);
  assert.equal(lihat.status, 200);
  assert.equal(lihat.body.data.no_hp, '62899****1223');
  assert.equal(lihat.body.data.bisa_dibatalkan, true);
  assert.equal(lihat.body.data.kode, body.data.kode);
  assert.equal(lihat.body.data.token, undefined);

  const batal = await publik.patch(`/public/bookings/${token}/cancel`);
  assert.equal(batal.status, 200);
  assert.equal(batal.body.data.status, 'dibatalkan');
  assert.equal(batal.body.data.bisa_dibatalkan, false);
  const lagi = await publik.patch(`/public/bookings/${token}/cancel`);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Booking ini sudah tidak aktif');

  assert.equal((await publik.get('/public/bookings/tokensalahtokensalah')).status, 404);
  assert.equal((await publik.get('/public/bookings/pendek')).status, 404);
});

test('penerima tamu: akses, daftar per tanggal urut jam, cari, filter, tambah lewat staf, batalkan', async () => {
  assert.equal((await request(app).get('/api/v1/bookings')).status, 401);
  assert.equal((await sebagai('waiters').get('/bookings')).status, 403);
  assert.equal((await sebagai('manager').get('/bookings')).status, 200);

  const tanggal = hariKerja();
  const sore = await publik.post('/public/bookings', dataBooking({ tanggal, jam: '16:00', nama: 'Budi Sore' }));
  const siang = await penerima.post('/bookings', dataBooking({ tanggal, jam: '11:00', nama: 'Ani Siang', catatan: '' }));
  assert.equal(siang.status, 201, JSON.stringify(siang.body));
  assert.equal(siang.body.data.sumber, 'staf');
  assert.equal(siang.body.data.catatan, null);

  const res = await penerima.get(`/bookings?tanggal=${tanggal}`);
  assert.equal(res.status, 200);
  const { items, meta, ringkasan } = res.body.data;
  assert.deepEqual(
    items.map((b) => b.nama),
    ['Ani Siang', 'Budi Sore'],
  );
  assert.deepEqual(
    items.map((b) => b.sumber),
    ['staf', 'online'],
  );
  assert.equal(items[0].token, undefined);
  assert.match(items[1].link_wa_pelanggan, /^https:\/\/wa\.me\/62899955\d+\?text=Halo%20Budi%20Sore/);
  assert.deepEqual(meta, { page: 1, limit: 20, total: 2 });
  assert.deepEqual(ringkasan, { tanggal, aktif: 2, hadir: 0, kuota_terpakai: 2, kuota_maks: 10 });

  const cariKode = await penerima.get(`/bookings?tanggal=${tanggal}&cari=${sore.body.data.kode}`);
  assert.deepEqual(
    cariKode.body.data.items.map((b) => b.nama),
    ['Budi Sore'],
  );
  const cariNama = await penerima.get(`/bookings?tanggal=${tanggal}&cari=ani`);
  assert.equal(cariNama.body.data.items.length, 1);
  const hpSore = (await db('bookings').where({ kode: sore.body.data.kode }).first()).no_hp;
  const cariHp = await penerima.get(`/bookings?tanggal=${tanggal}&cari=0${hpSore.slice(2)}`);
  assert.equal(cariHp.body.data.items[0].nama, 'Budi Sore');

  const batal = await penerima.patch(`/bookings/${siang.body.data.id}/status`, { status: 'dibatalkan' });
  assert.equal(batal.status, 200);
  assert.equal(batal.body.data.status, 'dibatalkan');
  assert.equal((await penerima.patch(`/bookings/${siang.body.data.id}/status`, { status: 'dibatalkan' })).status, 409);
  assert.equal((await penerima.patch(`/bookings/${sore.body.data.id ?? 0}/status`, { status: 'hadir' })).status, 400);
  assert.equal((await penerima.patch('/bookings/999999999/status', { status: 'dibatalkan' })).status, 404);

  const aktif = await penerima.get(`/bookings?tanggal=${tanggal}&status=aktif`);
  assert.deepEqual(
    aktif.body.data.items.map((b) => b.nama),
    ['Budi Sore'],
  );
});

test('batal otomatis: aktif dan lewat 15 menit dari jam booking -> batal_otomatis; yang belum lewat tetap', async () => {
  const telat = await sisipkanBooking(db.raw("now() - interval '16 minutes'"));
  const belum = await sisipkanBooking(db.raw("now() - interval '10 minutes'"));
  const hadir = await sisipkanBooking(db.raw("now() - interval '60 minutes'"), {
    status: 'hadir',
    waktu_hadir: db.fn.now(),
  });

  const dibatalkan = await booking.batalkanBookingTerlambat();
  assert.deepEqual(
    dibatalkan.map((b) => b.id),
    [telat.id],
  );
  const [t, b, h] = await Promise.all([telat, belum, hadir].map((x) => db('bookings').where({ id: x.id }).first()));
  assert.equal(t.status, 'batal_otomatis');
  assert.ok(t.waktu_batal);
  assert.equal(b.status, 'aktif');
  assert.equal(h.status, 'hadir');

  // Mengikuti settings booking.toleransi_telat_menit
  await pasangPengaturan({ 'booking.toleransi_telat_menit': 5 });
  await booking.batalkanBookingTerlambat();
  assert.equal((await db('bookings').where({ id: belum.id }).first()).status, 'batal_otomatis');
});

test('tamu booking datang: masuk antrean di bawah walk-in, atau langsung duduk; tanggal lain / telat ditolak', async () => {
  // Masuk antrean (meja belum siap)
  const b1 = await sisipkanBooking(db.raw("now() - interval '5 minutes'"));
  const walkIn = await penerima.post('/queue', { nama: 'Walk In Belakangan', no_hp: hpBaru(), jumlah_orang: 2 });
  assert.equal(walkIn.status, 201);
  const antre = await penerima.post('/queue', { booking_id: b1.id });
  assert.equal(antre.status, 201, JSON.stringify(antre.body));
  assert.equal(antre.body.data.sumber, 'booking');
  assert.equal((await db('bookings').where({ id: b1.id }).first()).status, 'hadir');
  const urutan = (await penerima.get('/queue')).body.data.items
    .filter((i) => i.status === 'menunggu' && i.no_hp.startsWith(PREFIX_HP))
    .map((i) => i.sumber);
  assert.deepEqual(urutan, ['walk_in', 'booking']);

  // Langsung duduk (ada meja kosong)
  const b2 = await sisipkanBooking(db.raw("now() + interval '20 minutes'"));
  const duduk = await penerima.post('/sessions', { table_ids: [idMeja], jumlah_orang: 4, booking_id: b2.id });
  assert.equal(duduk.status, 201, JSON.stringify(duduk.body));
  assert.equal((await db('bookings').where({ id: b2.id }).first()).status, 'hadir');

  // Booking besok tidak bisa "datang" hari ini
  const besok = await sisipkanBooking(db.raw("now() + interval '1 day'"));
  const salahHari = await penerima.post('/queue', { booking_id: besok.id });
  assert.equal(salahHari.status, 409);
  assert.equal(salahHari.body.message, 'Booking ini untuk tanggal lain');

  // Lewat 15 menit walau pengecek berkala belum jalan
  const telat = await sisipkanBooking(db.raw("now() - interval '20 minutes'"));
  const ditolak = await penerima.post('/queue', { booking_id: telat.id });
  assert.equal(ditolak.status, 409);
  assert.equal(ditolak.body.message, 'Booking sudah dibatalkan otomatis karena terlambat');
  await db('tables').where({ id: idMeja }).update({ status: 'kosong' });
  await db('dining_session_tables').whereIn('dining_session_id', db('dining_sessions').where({ booking_id: b2.id }).select('id')).del();
  await db('dining_sessions').where({ booking_id: b2.id }).del();
  const ditolakDuduk = await penerima.post('/sessions', { table_ids: [idMeja], jumlah_orang: 4, booking_id: telat.id });
  assert.equal(ditolakDuduk.status, 409);
  assert.equal(ditolakDuduk.body.message, 'Booking sudah dibatalkan otomatis karena terlambat');
});
