/**
 * Tes booking (kontrak API kelompok D):
 *   GET /public/bookings/dates, /slots · POST /public/bookings · GET dan PATCH /public/bookings/:token
 *   GET/POST /bookings, GET /bookings/dates, /slots · PATCH /bookings/:id/status
 *   pengecek "batal booking", dan tamu booking datang (POST /sessions, POST /queue)
 *
 * Aturan tanggal dan jam diuji sebagai fungsi murni dengan `sekarang` buatan, jadi hasilnya sama kapan pun tes
 * dijalankan. Tes lewat HTTP memakai hari biasa (bukan libur) minimal 3 hari ke depan, sehingga pengecek berkala
 * server yang mungkin sedang jalan di laptop tidak menyentuh data uji, dan pengecek di tes ini hanya dijalankan
 * dengan jam sebenarnya (booking asli di laptop tidak ikut dibatalkan).
 * Data uji: nomor HP 62899922..., meja BKU1, akun bk_*; semuanya dihapus di akhir dan pengaturan asli
 * dikembalikan.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { io as sambung } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9'; // layanan AI "mati": estimasi antrean memakai cadangan

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { initRealtime } = await import('../src/realtime/socket.js');
const { PENGATURAN } = await import('../src/db/seeds/02_settings.js');
const { resetBatasPermintaan } = await import('../src/middlewares/batas-permintaan.js');
const { namaLiburNasional, TAHUN_TERAKHIR_LIBUR } = await import('../src/config/libur-nasional.js');
const aturan = await import('../src/services/aturan-booking.js');
const { buatBooking, batalkanBookingTerlambat, ingatkanBookingDekat } = await import('../src/services/booking.service.js');

const app = createApp();
const tiket = {};
const idUser = {};
let simpananPengaturan = [];
let idMejaUji;
let server;
let realtime;
let alamat;
const semuaSoket = [];

const PREFIX_HP = '62899922';
let urutHp = 0;
/** Nomor HP uji baru setiap dipanggil: 0899922000001 -> tersimpan 62899922000001 */
const hpBaru = () => {
  urutHp += 1;
  return `0899922${String(urutHp).padStart(6, '0')}`;
};
const ke62 = (hp) => `62${hp.slice(1)}`;

const hariIni = () => aturan.tanggalWib(new Date());
const hariKe = (tanggal) => new Date(`${tanggal}T00:00:00Z`).getUTCDay();

/** Hari biasa pertama yang bukan libur nasional, mulai `dari` hari ke depan */
const hariBookingDari = (dari) => {
  for (let i = dari; ; i += 1) {
    const t = aturan.tambahHari(hariIni(), i);
    if (hariKe(t) !== 0 && hariKe(t) !== 6 && !namaLiburNasional(t)) return t;
  }
};
const sabtuBerikutnya = () => {
  for (let i = 1; ; i += 1) {
    const t = aturan.tambahHari(hariIni(), i);
    if (hariKe(t) === 6) return t;
  }
};

const TANGGAL = hariBookingDari(3);
const MAKS_HARI = 30;

const hapusDataUji = async () => {
  const idBooking = db('bookings').where('no_hp', 'like', `${PREFIX_HP}%`).select('id');
  const idMeja = db('tables').where('nomor', 'like', 'BKU%').select('id');
  await db('dining_sessions').whereIn('booking_id', idBooking).orWhereIn('table_id', idMeja).del();
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('bookings').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  await db('tables').where('nomor', 'like', 'BKU%').del();
  await db('users').where('username', 'like', 'bk\\_%').del();
};

/** Pengaturan awal + restoran buka 00:00–23:59, kuota longgar, jangkauan 30 hari */
const isiPengaturan = async (ubahan = {}) => {
  const nilai = {
    'restoran.jam_buka': '00:00',
    'restoran.jam_tutup': '23:59',
    'booking.maks_per_hari': 50,
    'booking.maks_hari_ke_depan': MAKS_HARI,
    ...ubahan,
  };
  await db('settings').del();
  await db('settings').insert(PENGATURAN.map((p) => ({ ...p, nilai: JSON.stringify(nilai[p.kunci] ?? p.nilai) })));
};

before(async () => {
  await hapusDataUji();
  simpananPengaturan = await db('settings').select('*');

  const akun = await db('users')
    .insert(
      ['penerima_tamu', 'waiters', 'dapur', 'manager'].map((peran) => ({
        nama: `BK ${peran}`,
        username: `bk_${peran}`,
        password_hash: 'x',
        peran,
      })),
    )
    .returning(['id', 'peran']);
  for (const { id, peran } of akun) {
    idUser[peran] = id;
    tiket[peran] = jwt.sign({ peran, mfa: true }, env.jwtSecret, { subject: String(id), expiresIn: '1h' });
  }

  [{ id: idMejaUji }] = await db('tables')
    .insert({ nomor: 'BKU1', area: 'indoor', kapasitas: 4, qr_token: 'bkuqrmeja000000001' })
    .returning('id');

  server = http.createServer(app);
  realtime = initRealtime(server);
  await new Promise((selesai) => server.listen(0, selesai));
  alamat = `http://localhost:${server.address().port}`;
});

beforeEach(async () => {
  await isiPengaturan();
  resetBatasPermintaan();
});

after(async () => {
  for (const s of semuaSoket) s.disconnect();
  await new Promise((selesai) => realtime.close(() => selesai()));
  await hapusDataUji();
  await db('settings').del();
  if (simpananPengaturan.length > 0) {
    await db('settings').insert(simpananPengaturan.map((b) => ({ ...b, nilai: JSON.stringify(b.nilai) })));
  }
  await db.destroy();
});

const publik = {
  get: (url) => request(app).get(`/api/v1/public/bookings${url}`),
  post: (body) => request(app).post('/api/v1/public/bookings').send(body),
  patch: (url) => request(app).patch(`/api/v1/public/bookings${url}`),
};
const sebagai = (peran) => ({
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiket[peran]}`).send(body),
});
const penerima = sebagai('penerima_tamu');

const dataBooking = (ubahan = {}) => ({
  nama: 'Uji Booking',
  no_hp: hpBaru(),
  jumlah_orang: 6,
  tanggal: TANGGAL,
  jam: '12:30',
  ...ubahan,
});

/** Booking langsung di database (melewati aturan), untuk keadaan yang sulit dibuat lewat API */
let urutKode = 0;
const sisipkanBooking = async (ubahan = {}) => {
  urutKode += 1;
  const [b] = await db('bookings')
    .insert({
      kode: `BK-Z${String(urutKode).padStart(3, '0')}`,
      token: `bkuji${String(urutKode).padStart(14, '0')}`,
      nama: 'Tamu Booking',
      no_hp: ke62(hpBaru()),
      jumlah_orang: 4,
      waktu_booking: db.fn.now(),
      ...ubahan,
    })
    .returning('*');
  return b;
};

const terpakai = async (tanggal) => {
  const [awal, akhir] = aturan.rentangTanggal(tanggal);
  const { n } = await db('bookings')
    .whereIn('status', ['aktif', 'hadir'])
    .where('waktu_booking', '>=', awal)
    .where('waktu_booking', '<', akhir)
    .first(db.raw('count(*)::int AS n'));
  return n;
};

/** Sambung sebagai staf (seperti tablet penerima tamu), menunggu sampai tersambung */
const sambungStaf = (peran) =>
  new Promise((selesai, gagal) => {
    const socket = sambung(alamat, {
      auth: { token: tiket[peran] },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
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

// ===== Aturan (fungsi murni, `sekarang` buatan) =====

const ATUR = aturan.pengaturanBooking({});
/** Senin 30 Nov 2026 pukul HH:MM WIB */
const seninPukul = (jam) => aturan.waktuWib('2026-11-30', jam);

test('aturan: slot tiap 30 menit dari jam mulai sampai jam akhir', () => {
  const slot = aturan.daftarJamSlot(ATUR);
  assert.equal(slot.length, 17);
  assert.equal(slot[0], '09:00');
  assert.equal(slot.at(-1), '17:00');
  assert.deepEqual(
    aturan.daftarJamSlot({ ...ATUR, 'booking.jam_mulai': '10:15', 'booking.jam_akhir': '11:30' }),
    ['10:15', '10:45', '11:15'],
  );
});

test('aturan: alasan tanggal ditolak, urut dari yang paling mendasar', () => {
  const cek = (tanggal, ubah = {}) =>
    aturan.alasanTanggal({ tanggal, hariIni: '2026-11-23', atur: ATUR, terpakai: 3, ...ubah });

  assert.equal(cek('2026-11-24'), null, 'Selasa biasa');
  assert.equal(cek('2026-11-22'), 'Tanggal sudah lewat');
  assert.equal(cek('2026-12-07'), null, 'tepat 14 hari');
  assert.equal(cek('2026-12-08'), 'Booking paling jauh 14 hari ke depan');
  assert.equal(cek('2026-11-28'), 'Booking hanya untuk hari biasa (Senin–Jumat)');
  assert.equal(cek('2026-11-29'), 'Booking hanya untuk hari biasa (Senin–Jumat)');
  assert.equal(
    cek('2026-12-25', { hariIni: '2026-12-21' }),
    'Tanggal ini hari libur nasional (Kelahiran Yesus Kristus)',
  );
  assert.equal(cek('2026-11-24', { atur: { ...ATUR, 'booking.maks_per_hari': 0 } }), 'Booking sedang ditutup');
  assert.equal(cek('2026-11-24', { terpakai: 10 }), 'Kuota booking tanggal ini sudah penuh');
  assert.equal(cek('2026-11-24', { terpakai: 12 }), 'Kuota booking tanggal ini sudah penuh', 'kuota diturunkan manager');
});

test('aturan: pelanggan paling lambat 6 jam sebelumnya, staf boleh sampai jam sekarang', () => {
  const lihat = (jamSekarang, staf = false) =>
    aturan.ketersediaan({ tanggal: '2026-11-30', sekarang: seninPukul(jamSekarang), atur: ATUR, terpakai: 3, staf });
  const tersedia = (hasil) => hasil.slots.filter((s) => s.tersedia).map((s) => s.jam);

  const pagi = lihat('10:00');
  assert.equal(pagi.bisa_booking, true);
  assert.equal(pagi.sisa_kuota, 7);
  assert.equal(pagi.slots.length, 17);
  assert.deepEqual(tersedia(pagi), ['16:00', '16:30', '17:00'], 'tepat 6 jam masih boleh');

  assert.deepEqual(lihat('11:01'), {
    tanggal: '2026-11-30',
    bisa_booking: false,
    alasan: 'Booking paling lambat 6 jam sebelumnya',
    sisa_kuota: 0,
    slots: [],
  });

  const staf = lihat('16:10', true);
  assert.deepEqual(tersedia(staf), ['16:30', '17:00']);
  assert.equal(lihat('17:01', true).alasan, 'Jam booking sudah lewat');
});

test('aturan: tamu booking datang paling lambat jam booking + toleransi, dan hanya di harinya', () => {
  const booking = { waktu_booking: seninPukul('12:30') };
  const cek = (sekarang) => aturan.alasanTolakKedatangan({ booking, sekarang, atur: ATUR });

  assert.equal(cek(seninPukul('09:00')), null, 'datang lebih awal di hari yang sama boleh');
  assert.equal(cek(seninPukul('12:45')), null, 'tepat batas toleransi masih boleh');
  assert.equal(cek(new Date(seninPukul('12:45').getTime() + 1000)), 'Booking sudah dibatalkan otomatis karena terlambat');
  assert.equal(cek(aturan.waktuWib('2026-11-29', '20:00')), 'Booking ini untuk Senin, 30 November 2026, bukan hari ini');
});

test('libur nasional: tanggal valid dan daftar masih mencakup tahun ini', () => {
  assert.equal(namaLiburNasional('2026-08-17'), 'Hari Kemerdekaan Republik Indonesia');
  assert.equal(namaLiburNasional('2026-11-30'), null);
  assert.equal(namaLiburNasional('constructor'), null);
  assert.ok(
    TAHUN_TERAKHIR_LIBUR >= Number(hariIni().slice(0, 4)),
    'Daftar libur nasional (api/src/config/libur-nasional.js) perlu ditambah tahun ini dari SKB 3 Menteri',
  );
});

// ===== Pelanggan: tanggal dan slot =====

test('GET /public/bookings/dates: hari ini sampai batas paling jauh, akhir pekan ditolak', async () => {
  const res = await publik.get('/dates');

  assert.equal(res.status, 200);
  const { items } = res.body.data;
  assert.equal(items.length, MAKS_HARI + 1);
  assert.equal(items[0].tanggal, hariIni());
  assert.equal(items.at(-1).tanggal, aturan.tambahHari(hariIni(), MAKS_HARI));
  assert.ok(!('slots' in items[0]));

  const sabtu = items.find((i) => i.tanggal === sabtuBerikutnya());
  assert.deepEqual(sabtu, {
    tanggal: sabtuBerikutnya(),
    bisa_booking: false,
    alasan: 'Booking hanya untuk hari biasa (Senin–Jumat)',
    sisa_kuota: 0,
  });
  const uji = items.find((i) => i.tanggal === TANGGAL);
  assert.equal(uji.bisa_booking, true);
  assert.equal(uji.sisa_kuota, 50 - (await terpakai(TANGGAL)));
});

test('GET /public/bookings/slots: 17 slot, sisa kuota; tanggal salah -> 400', async () => {
  const res = await publik.get(`/slots?tanggal=${TANGGAL}`);

  assert.equal(res.status, 200);
  const data = res.body.data;
  assert.equal(data.tanggal, TANGGAL);
  assert.equal(data.bisa_booking, true);
  assert.equal(data.slots.length, 17);
  assert.ok(data.slots.every((s) => s.tersedia), 'tiga hari lagi: semua slot lewat dari 6 jam');
  assert.equal(data.sisa_kuota, 50 - (await terpakai(TANGGAL)));

  const sabtu = await publik.get(`/slots?tanggal=${sabtuBerikutnya()}`);
  assert.equal(sabtu.status, 200, 'tidak bisa tetap 200');
  assert.equal(sabtu.body.data.alasan, 'Booking hanya untuk hari biasa (Senin–Jumat)');
  assert.deepEqual(sabtu.body.data.slots, []);

  assert.equal((await publik.get('/slots?tanggal=2026-02-30')).status, 400);
  assert.equal((await publik.get('/slots')).status, 400);
});

// ===== Pelanggan: booking =====

test('POST /public/bookings: 201, kode mudah dibaca, waktu WIB, batas hadir, data tersimpan rapi', async () => {
  const hp = hpBaru();
  const res = await publik.post(dataBooking({ nama: '  Rina  ', no_hp: hp, catatan: '  Minta saung kalau bisa  ' }));

  assert.equal(res.status, 201);
  const d = res.body.data;
  assert.match(d.kode, /^BK-[2-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(d.nama, 'Rina');
  assert.equal(d.no_hp, `${ke62(hp).slice(0, 5)}****${hp.slice(-4)}`, 'nomor HP disamarkan');
  assert.equal(d.tanggal, TANGGAL);
  assert.equal(d.jam, '12:30');
  assert.equal(d.waktu_booking, aturan.waktuWib(TANGGAL, '12:30').toISOString());
  assert.equal(d.batas_hadir, aturan.waktuWib(TANGGAL, '12:45').toISOString());
  assert.equal(d.status, 'aktif');
  assert.equal(d.bisa_dibatalkan, true);
  assert.ok(d.token.length >= 16);
  assert.equal(d.link_booking, `/booking/${d.token}`);
  assert.ok(d.link_wa_outlet.startsWith('https://wa.me/628138935935?text='));
  assert.ok(decodeURIComponent(d.link_wa_outlet).includes(d.kode));
  assert.ok(!('id' in d));

  const baris = await db('bookings').where({ token: d.token }).first();
  assert.equal(baris.no_hp, ke62(hp));
  assert.equal(baris.catatan, 'Minta saung kalau bisa');
  assert.equal(baris.dibuat_oleh, null);

  const tanpaCatatan = await publik.post(dataBooking({ catatan: '   ' }));
  assert.equal(tanpaCatatan.status, 201);
  assert.equal((await db('bookings').where({ token: tanpaCatatan.body.data.token }).first()).catatan, null);
});

test('POST /public/bookings: kabar booking:berubah sampai ke penerima tamu', async () => {
  const tablet = await sambungStaf('penerima_tamu');
  const kabar = tungguEvent(tablet, 'booking:berubah', (isi) => isi.aksi === 'baru');

  const res = await publik.post(dataBooking());
  const isi = await kabar;
  assert.equal(isi.booking.kode, res.body.data.kode);
  assert.equal(isi.booking.status, 'aktif');
  assert.ok(Number.isInteger(isi.booking.id));
  assert.ok(!JSON.stringify(isi).includes(res.body.data.token), 'token pelanggan tidak dikirim ke staf');
});

test('POST /public/bookings: validasi per field', async () => {
  const res = await publik.post({
    nama: ' ',
    no_hp: '12345',
    jumlah_orang: 31,
    tanggal: '2026-02-30',
    jam: '25:00',
    catatan: 'x'.repeat(201),
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Input tidak valid');
  assert.deepEqual(res.body.errors.map((e) => e.field).sort(), ['catatan', 'jam', 'jumlah_orang', 'nama', 'no_hp', 'tanggal']);

  const bukanSlot = await publik.post(dataBooking({ jam: '12:15' }));
  assert.equal(bukanSlot.status, 400);
  assert.deepEqual(bukanSlot.body.errors, [{ field: 'jam', message: 'Pilih jam booking 09:00–17:00, tiap 30 menit' }]);
});

test('POST /public/bookings: tanggal yang ditolak -> 409 dengan alasan', async () => {
  const cek = async (tanggal, pesan) => {
    const res = await publik.post(dataBooking({ tanggal }));
    assert.equal(res.status, 409, tanggal);
    assert.equal(res.body.message, pesan);
  };
  await cek(sabtuBerikutnya(), 'Booking hanya untuk hari biasa (Senin–Jumat)');
  await cek(aturan.tambahHari(hariIni(), -1), 'Tanggal sudah lewat');
  await cek(aturan.tambahHari(hariIni(), MAKS_HARI + 1), `Booking paling jauh ${MAKS_HARI} hari ke depan`);
});

test('POST /public/bookings: satu nomor HP satu booking aktif per tanggal; setelah batal boleh lagi', async () => {
  const hp = hpBaru();
  const pertama = await publik.post(dataBooking({ no_hp: hp }));
  assert.equal(pertama.status, 201);

  const kedua = await publik.post(dataBooking({ no_hp: hp, jam: '15:00' }));
  assert.equal(kedua.status, 409);
  assert.equal(kedua.body.message, `Nomor ini sudah punya booking di tanggal tersebut (${pertama.body.data.kode})`);

  assert.equal((await publik.patch(`/${pertama.body.data.token}/cancel`)).status, 200);
  assert.equal((await publik.post(dataBooking({ no_hp: hp, jam: '15:00' }))).status, 201);
});

test('kuota: penuh -> 409, batal mengembalikan kuota, booking bersamaan tidak melewati kuota', async () => {
  await isiPengaturan({ 'booking.maks_per_hari': (await terpakai(TANGGAL)) + 1 });

  const pertama = await penerima.post('/bookings', dataBooking());
  assert.equal(pertama.status, 201);
  const penuh = await publik.post(dataBooking());
  assert.equal(penuh.status, 409);
  assert.equal(penuh.body.message, 'Kuota booking tanggal ini sudah penuh');
  assert.equal((await publik.get(`/slots?tanggal=${TANGGAL}`)).body.data.alasan, 'Kuota booking tanggal ini sudah penuh');

  assert.equal((await penerima.patch(`/bookings/${pertama.body.data.id}/status`, { status: 'dibatalkan' })).status, 200);

  // Sisa kuota 1, tiga booking datang bersamaan: tepat satu yang masuk
  const hasil = await Promise.all([1, 2, 3].map(() => penerima.post('/bookings', dataBooking())));
  assert.deepEqual(hasil.map((r) => r.status).sort(), [201, 409, 409]);
});

test('POST /public/bookings: 6 kali dalam 10 menit dari satu perangkat -> 429', async () => {
  for (let i = 0; i < 5; i += 1) assert.equal((await publik.post(dataBooking())).status, 201);
  const keenam = await publik.post(dataBooking());
  assert.equal(keenam.status, 429);
  assert.equal(keenam.body.message, 'Terlalu banyak percobaan, coba lagi nanti');

  // Staf mencatat booking tanpa batas
  assert.equal((await penerima.post('/bookings', dataBooking())).status, 201);
});

test('aturan 6 jam: pelanggan ditolak, staf boleh (jam buatan, booking tetap di masa depan)', async () => {
  const sekarang = aturan.waktuWib(TANGGAL, '05:00');
  const data = { ...dataBooking({ jam: '09:00' }), no_hp: ke62(hpBaru()) };

  await assert.rejects(buatBooking(data, { sekarang }), (err) => {
    assert.equal(err.statusCode, 409);
    assert.equal(err.message, 'Booking paling lambat 6 jam sebelumnya');
    return true;
  });

  const olehStaf = await buatBooking(data, { idStaf: idUser.penerima_tamu, sekarang });
  assert.equal(olehStaf.status, 'aktif');
  assert.equal(olehStaf.sumber, 'staf');
  assert.equal(olehStaf.jam, '09:00');
});

test('GET /public/bookings/:token dan batal: bentuk data, 404, 409 kalau sudah tidak aktif', async () => {
  const { token, kode } = (await publik.post(dataBooking({ catatan: 'Ulang tahun' }))).body.data;

  const lihat = await publik.get(`/${token}`);
  assert.equal(lihat.status, 200);
  assert.deepEqual(Object.keys(lihat.body.data).sort(), [
    'batas_hadir',
    'bisa_dibatalkan',
    'catatan',
    'jam',
    'jumlah_orang',
    'kode',
    'link_wa_outlet',
    'nama',
    'no_hp',
    'status',
    'tanggal',
    'waktu_batal',
    'waktu_booking',
    'waktu_hadir',
  ]);
  assert.equal(lihat.body.data.kode, kode);
  assert.equal(lihat.body.data.catatan, 'Ulang tahun');

  assert.equal((await publik.get('/tokenyangtidakadasamasekali')).status, 404);
  assert.equal((await publik.get('/bukan%20token')).body.message, 'Booking tidak ditemukan');

  const batal = await publik.patch(`/${token}/cancel`);
  assert.equal(batal.status, 200);
  assert.equal(batal.body.data.status, 'dibatalkan');
  assert.equal(batal.body.data.bisa_dibatalkan, false);
  assert.ok(batal.body.data.waktu_batal);

  const lagi = await publik.patch(`/${token}/cancel`);
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Booking ini sudah tidak aktif');
});

// ===== Staf =====

test('cek booking dengan kode + nomor HP (revisi 7 Des): link kembali, salah satu salah -> 404 yang sama, batas 10', async () => {
  const cek = (body) => request(app).post('/api/v1/public/bookings/cek').send(body);
  const hp = hpBaru();
  const baru = await publik.post(dataBooking({ no_hp: hp }));
  assert.equal(baru.status, 201);
  const { kode, token } = baru.body.data;

  // Cocok: kode boleh huruf kecil atau tanpa "BK-", nomor HP boleh 08.../+62...
  for (const [k, h] of [
    [kode, hp],
    [kode.toLowerCase(), `+62${hp.slice(1)}`],
    [kode.slice(3), hp],
  ]) {
    const res = await cek({ kode: k, no_hp: h });
    assert.equal(res.status, 200, `${k} ${h}: ${JSON.stringify(res.body)}`);
    assert.deepEqual(res.body.data, { token, link_booking: `/booking/${token}` });
  }

  // Nomor HP lain atau kode lain: pesan sama, tidak membocorkan bahwa kodenya ada
  const salahHp = await cek({ kode, no_hp: hpBaru() });
  const salahKode = await cek({ kode: 'BK-2222', no_hp: hp });
  for (const res of [salahHp, salahKode]) {
    assert.equal(res.status, 404);
    assert.equal(res.body.message, 'Kode booking atau nomor HP tidak cocok');
  }

  // Booking yang sudah dibatalkan tetap bisa dicek (halaman statusnya menjelaskan)
  await publik.patch(`/${token}/cancel`);
  assert.equal((await cek({ kode, no_hp: hp })).status, 200);

  // Validasi
  assert.equal((await cek({ kode: 'BK-12', no_hp: hp })).status, 400);
  assert.equal((await cek({ kode, no_hp: '123' })).status, 400);
  assert.equal((await cek({ kode })).status, 400);

  // Batas: 10 percobaan (setelah validasi) per 10 menit per perangkat; 4 sudah terpakai di atas + 2 salah + 1 batal
  const kode429 = [];
  for (let i = 0; i < 6; i += 1) kode429.push((await cek({ kode: 'BK-3333', no_hp: hp })).status);
  assert.deepEqual(kode429.slice(-2), [429, 429], kode429.join(','));
});

test('akses staf: tanpa login 401, dapur 403, penerima tamu, waiters, dan manager boleh', async () => {
  assert.equal((await request(app).get('/api/v1/bookings')).status, 401);
  assert.equal((await sebagai('dapur').get('/bookings')).status, 403);
  assert.equal((await sebagai('dapur').post('/bookings', dataBooking())).status, 403);
  assert.equal((await sebagai('waiters').get('/bookings')).status, 200, 'waiters ikut mengurus booking (30 Nov)');
  assert.equal((await sebagai('waiters').get('/bookings/dates')).status, 200);
  assert.equal((await penerima.get('/bookings')).status, 200);
  assert.equal((await sebagai('manager').get('/bookings/dates')).status, 200);
});

test('POST /bookings (staf): sumber staf, pencatat tersimpan, link booking untuk dikirim ke tamu', async () => {
  const res = await penerima.post('/bookings', dataBooking({ nama: 'Pak Hendra', jumlah_orang: 12, jam: '11:00' }));

  assert.equal(res.status, 201);
  const d = res.body.data;
  assert.ok(Number.isInteger(d.id));
  assert.equal(d.sumber, 'staf');
  assert.equal(d.no_hp.startsWith(PREFIX_HP), true, 'staf melihat nomor lengkap');
  assert.equal(d.link_booking, `/booking/${d.token}`);
  assert.equal((await db('bookings').where({ id: d.id }).first()).dibuat_oleh, idUser.penerima_tamu);
});

test('GET /bookings: satu tanggal urut jam datang, tanpa token, ringkasan, filter status dan cari', async () => {
  const pagi = (await penerima.post('/bookings', dataBooking({ nama: 'Bu Sari Pagi', jam: '09:30' }))).body.data;
  const siangHp = hpBaru();
  const siang = (await publik.post(dataBooking({ nama: 'Mas Joko Siang', no_hp: siangHp, jam: '13:00' }))).body.data;
  const batal = (await penerima.post('/bookings', dataBooking({ nama: 'Batal Sore', jam: '16:00' }))).body.data;
  await penerima.patch(`/bookings/${batal.id}/status`, { status: 'dibatalkan' });

  const res = await penerima.get(`/bookings?tanggal=${TANGGAL}&limit=100`);
  assert.equal(res.status, 200);
  const { items, meta, ringkasan } = res.body.data;
  const waktu = items.map((i) => i.waktu_booking);
  assert.deepEqual(waktu, [...waktu].sort(), 'urut jam datang');
  assert.ok(items.every((i) => !('token' in i)), 'token pelanggan tidak dikirim ke staf');
  assert.equal(meta.total, items.length);

  const item = (kode) => items.find((i) => i.kode === kode);
  assert.equal(item(pagi.kode).sumber, 'staf');
  assert.equal(item(siang.kode).sumber, 'online');
  assert.equal(item(siang.kode).terlambat, false);
  assert.equal(item(batal.kode).status, 'dibatalkan');
  const wa = decodeURIComponent(item(siang.kode).link_wa_pelanggan);
  assert.ok(wa.startsWith(`https://wa.me/${ke62(siangHp)}?text=Halo Mas Joko Siang`));
  assert.ok(wa.includes('pukul 13.00 WIB') && wa.includes('paling lambat pukul 13.15 WIB'));

  assert.equal(ringkasan.tanggal, TANGGAL);
  assert.equal(ringkasan.kuota_terpakai, ringkasan.aktif + ringkasan.hadir);
  assert.equal(ringkasan.kuota_terpakai, await terpakai(TANGGAL));
  assert.equal(ringkasan.kuota_maks, 50);
  assert.equal(ringkasan.aktif + ringkasan.hadir + ringkasan.batal, meta.total);

  const hanyaBatal = (await penerima.get(`/bookings?tanggal=${TANGGAL}&status=batal&limit=100`)).body.data;
  assert.ok(hanyaBatal.items.some((i) => i.kode === batal.kode));
  assert.ok(hanyaBatal.items.every((i) => ['dibatalkan', 'batal_otomatis'].includes(i.status)));
  assert.equal(hanyaBatal.ringkasan.kuota_terpakai, ringkasan.kuota_terpakai, 'ringkasan tidak ikut filter');

  const cari = async (kata) =>
    (await penerima.get(`/bookings?tanggal=${TANGGAL}&cari=${encodeURIComponent(kata)}&limit=100`)).body.data.items.map(
      (i) => i.kode,
    );
  assert.deepEqual(await cari(siang.kode.toLowerCase()), [siang.kode], 'kode, huruf kecil');
  assert.deepEqual(await cari('joko'), [siang.kode], 'nama');
  assert.deepEqual(await cari(siangHp), [siang.kode], 'nomor HP ditulis 08...');
  assert.deepEqual(await cari('%'), [], 'tanda % dicari apa adanya');

  assert.equal((await penerima.get('/bookings?status=lain')).status, 400);
  assert.equal((await penerima.get('/bookings?tanggal=2026-13-01')).status, 400);
});

test('PATCH /bookings/:id/status: hanya dibatalkan dari aktif', async () => {
  const { id } = (await penerima.post('/bookings', dataBooking())).body.data;

  assert.equal((await penerima.patch(`/bookings/${id}/status`, { status: 'hadir' })).status, 400);
  const res = await penerima.patch(`/bookings/${id}/status`, { status: 'dibatalkan' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'dibatalkan');

  const lagi = await penerima.patch(`/bookings/${id}/status`, { status: 'dibatalkan' });
  assert.equal(lagi.status, 409);
  assert.equal(lagi.body.message, 'Booking ini sudah tidak aktif');
  assert.equal((await penerima.patch('/bookings/999999999/status', { status: 'dibatalkan' })).status, 404);
});

test('GET /bookings/dates dan /slots (staf): bentuk sama dengan publik', async () => {
  const tanggal = await penerima.get('/bookings/dates');
  assert.equal(tanggal.status, 200);
  assert.equal(tanggal.body.data.items.length, MAKS_HARI + 1);

  const slot = await penerima.get(`/bookings/slots?tanggal=${TANGGAL}`);
  assert.equal(slot.status, 200);
  assert.equal(slot.body.data.slots.length, 17);
});

// ===== Batal otomatis dan tamu booking datang =====

test('pengecek: aktif yang lewat toleransi -> batal_otomatis, yang belum lewat tetap aktif', async () => {
  const menit = (n) => db.raw(`now() - make_interval(mins => ${n})`);
  const telat = await sisipkanBooking({ waktu_booking: menit(16) });
  const belum = await sisipkanBooking({ waktu_booking: menit(10) });

  await batalkanBookingTerlambat();

  const t = await db('bookings').where({ id: telat.id }).first();
  assert.equal(t.status, 'batal_otomatis');
  assert.ok(t.waktu_batal);
  assert.equal((await db('bookings').where({ id: belum.id }).first()).status, 'aktif');
});

test('pengingat booking (revisi 7 Des): sekali per booking, hanya yang aktif dan mulai <= 30 menit lagi', async () => {
  const lagi = (n) => db.raw(`now() + make_interval(mins => ${n})`);
  const dekat = await sisipkanBooking({ waktu_booking: lagi(20), nama: 'Bapak Andi', jumlah_orang: 8 });
  const jauh = await sisipkanBooking({ waktu_booking: lagi(90) });
  const batal = await sisipkanBooking({ waktu_booking: lagi(15), status: 'dibatalkan', waktu_batal: db.fn.now() });
  const lewat = await sisipkanBooking({ waktu_booking: lagi(-5) });

  // Waiters dan manager ikut menerima (room reception); dapur tidak
  const waiters = await sambungStaf('waiters');
  const dapur = await sambungStaf('dapur');
  const kabarWaiters = tungguEvent(waiters, 'booking:pengingat', (isi) => isi.id === dekat.id);
  let dapurDapat = false;
  dapur.on('booking:pengingat', () => {
    dapurDapat = true;
  });

  const pertama = await ingatkanBookingDekat();
  assert.deepEqual(
    pertama.map((b) => b.id).filter((id) => [dekat.id, jauh.id, batal.id, lewat.id].includes(id)),
    [dekat.id],
  );
  const isi = await kabarWaiters;
  assert.equal(isi.nama, 'Bapak Andi');
  assert.equal(isi.jumlah_orang, 8);
  assert.ok(isi.menit_lagi >= 19 && isi.menit_lagi <= 21, `menit_lagi ${isi.menit_lagi}`);
  assert.match(isi.jam, /^\d{2}:\d{2}$/);
  assert.ok(isi.link_wa.startsWith(`https://wa.me/${dekat.no_hp}?text=`));
  assert.ok((await db('bookings').where({ id: dekat.id }).first()).waktu_diingatkan);

  // Putaran berikutnya tidak mengingatkan lagi
  const kedua = await ingatkanBookingDekat();
  assert.ok(!kedua.some((b) => b.id === dekat.id));

  await new Promise((r) => setTimeout(r, 200));
  assert.equal(dapurDapat, false, 'dapur tidak menerima pengingat booking');
});

test('datang: dudukkan booking hari ini -> 201, booking hadir', async () => {
  const booking = await sisipkanBooking({ jumlah_orang: 4 });

  const res = await penerima.post('/sessions', { table_ids: [idMejaUji], jumlah_orang: 4, booking_id: booking.id });
  assert.equal(res.status, 201);
  const b = await db('bookings').where({ id: booking.id }).first();
  assert.equal(b.status, 'hadir');
  assert.ok(b.waktu_hadir);
  assert.equal((await db('dining_sessions').where({ id: res.body.data.id }).first()).booking_id, booking.id);

  const lagi = await penerima.post('/sessions', { table_ids: [idMejaUji], jumlah_orang: 4, booking_id: booking.id });
  assert.equal(lagi.status, 409);

  // Meja uji dikosongkan lagi untuk tes berikutnya
  await db('dining_sessions').where({ table_id: idMejaUji }).del();
  await db('tables').where({ id: idMejaUji }).update({ status: 'kosong', gabung_dengan: null });
});

test('datang: booking hari lain, terlambat, atau sudah dibatalkan ditolak (dudukkan dan antrean)', async () => {
  const besok = (await penerima.post('/bookings', dataBooking())).body.data;
  const telat = await sisipkanBooking({ waktu_booking: db.raw('now() - make_interval(mins => 20)') });
  const dibatalkan = await sisipkanBooking({ status: 'dibatalkan', waktu_batal: db.fn.now() });

  const dudukkan = (id) => penerima.post('/sessions', { table_ids: [idMejaUji], jumlah_orang: 4, booking_id: id });
  const antre = (id) => penerima.post('/queue', { booking_id: id });

  for (const kirim of [dudukkan, antre]) {
    const lain = await kirim(besok.id);
    assert.equal(lain.status, 409);
    assert.equal(lain.body.message, `Booking ini untuk ${aturan.tanggalPanjang(TANGGAL)}, bukan hari ini`);

    const t = await kirim(telat.id);
    assert.equal(t.status, 409);
    assert.equal(t.body.message, 'Booking sudah dibatalkan otomatis karena terlambat');

    const d = await kirim(dibatalkan.id);
    assert.equal(d.status, 409);
    assert.equal(d.body.message, 'Booking ini sudah tidak aktif');
  }
  assert.equal((await db('tables').where({ id: idMejaUji }).first()).status, 'kosong', 'meja tidak berubah');
});

test('datang: meja belum ada -> masuk antrean dari booking, booking hadir', async () => {
  const booking = await sisipkanBooking({ nama: 'Rombongan Booking', jumlah_orang: 9 });

  const res = await penerima.post('/queue', { booking_id: booking.id });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.sumber, 'booking');
  assert.equal(res.body.data.nama, 'Rombongan Booking');
  assert.equal(res.body.data.jumlah_orang, 9);
  assert.equal((await db('bookings').where({ id: booking.id }).first()).status, 'hadir');
});
