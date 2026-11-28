/**
 * UJI FITUR "Dashboard antrean" (dokumen Pembagian Tugas): simulasi 150 antrean berjalan tertib.
 *
 * Skenario (semua lewat endpoint asli, seperti HP pelanggan dan HP penerima tamu):
 *   1. 150 grup mendaftar dalam gelombang bersamaan: 60 lewat QR pelanggan (POST /public/queue),
 *      60 lewat form manual penerima tamu (POST /queue), 30 tamu booking (POST /queue + booking_id).
 *      Tamu booking SENGAJA didaftarkan paling awal.
 *   2. Penerima tamu melayani sampai antrean habis, selalu memanggil posisi 1 dari GET /queue:
 *      hadir (pilih meja dari GET /tables/suggest + POST /sessions), hadir sebagian lalu sisanya datang,
 *      tidak hadir, tidak datang 5 menit (pengecek berkala), dan salah tekan panggil.
 *      Meja penuh -> kunjungan terlama selesai dan mejanya dibersihkan (seperti di restoran).
 *   3. Diperiksa: nomor tidak kembar, posisi selalu 1..n tanpa lubang, walk-in selalu dilayani sebelum
 *      booking, satu meja tidak pernah punya dua kunjungan aktif, dan semua 150 antrean selesai.
 *
 * Meja asli disembunyikan sementara (aktif = false) dan dikembalikan di akhir.
 * Data uji: meja SM.., nomor HP 62899922..., booking BK-SM.., akun sim_...
 */
import { test, before, after } from 'node:test';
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

const JUMLAH = { publik: 60, manual: 60, booking: 30 };
const TOTAL = JUMLAH.publik + JUMLAH.manual + JUMLAH.booking;
// Pendaftaran yang dikirim bersamaan. 10 = 5 lewat QR + 5 manual: semua permintaan tes datang dari satu
// alamat, jadi QR per gelombang tidak boleh melewati batas 5 per perangkat
const GELOMBANG = 10;

const app = createApp();
let tiketPenerima;
let simpananPengaturan = [];
let mejaAsliAktif = [];

// 12 meja indoor (8 x 4 kursi, 4 x 6 kursi) dan 6 saung (3 x 4, 3 x 6)
const MEJA_SIM = [
  ...Array.from({ length: 12 }, (_, i) => ({ nomor: `SM${String(i + 1).padStart(2, '0')}`, area: 'indoor', kapasitas: i < 8 ? 4 : 6 })),
  ...Array.from({ length: 6 }, (_, i) => ({ nomor: `SM${String(i + 21)}`, area: 'saung', kapasitas: i < 3 ? 4 : 6 })),
];

const hapusDataUji = async () => {
  const idMejaSim = db('tables').where('nomor', 'like', 'SM%').select('id');
  await db('dining_session_tables').whereIn('table_id', idMejaSim).del();
  await db('dining_sessions').whereIn('table_id', idMejaSim).del();
  await db('queue_entries').where('no_hp', 'like', '62899922%').del();
  await db('bookings').where('kode', 'like', 'BK-SM%').del();
  await db('tables').where('nomor', 'like', 'SM%').update({ gabung_dengan: null, status: 'kosong' });
  await db('tables').where('nomor', 'like', 'SM%').del();
  await db('users').where('username', 'like', 'sim\\_%').del();
};

before(async () => {
  await hapusDataUji();
  simpananPengaturan = await db('settings').select('*');
  await db('settings').del();
  await db('settings').insert(
    PENGATURAN.map((p) => ({
      ...p,
      nilai: JSON.stringify({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '23:59' }[p.kunci] ?? p.nilai),
    })),
  );
  mejaAsliAktif = await db('tables').where({ aktif: true }).pluck('id');
  if (mejaAsliAktif.length > 0) await db('tables').whereIn('id', mejaAsliAktif).update({ aktif: false });

  const [penerima] = await db('users')
    .insert({ nama: 'Sim Penerima', username: 'sim_penerima', password_hash: 'x', peran: 'penerima_tamu' })
    .returning('id');
  tiketPenerima = jwt.sign({ peran: 'penerima_tamu' }, env.jwtSecret, { subject: String(penerima.id), expiresIn: '1h' });

  await db('tables').insert(MEJA_SIM.map((m, i) => ({ ...m, qr_token: `simqrmeja${String(i).padStart(10, '0')}` })));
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

const staf = {
  get: (url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${tiketPenerima}`),
  post: (url, body) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${tiketPenerima}`).send(body),
  patch: (url, body) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${tiketPenerima}`).send(body),
};

/** Ambil hasil dan pastikan kodenya benar (pesan jelas kalau gagal) */
const harus = async (permintaan, kode, keterangan) => {
  const res = await permintaan;
  assert.equal(res.status, kode, `${keterangan}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
};

const hp = (n) => `0899922${String(n).padStart(6, '0')}`;
/** Jumlah orang bervariasi 1..12 (rombongan besar perlu gabung meja) */
const orang = (n) => [2, 4, 3, 5, 2, 6, 4, 8, 1, 3, 4, 12][n % 12];

/** Kunjungan terlama di meja simulasi selesai, mejanya langsung dibersihkan (kosong lagi) */
const selesaikanKunjunganTerlama = async () => {
  const idMejaSim = db('tables').where('nomor', 'like', 'SM%').select('id');
  const k = await db('dining_sessions').where({ status: 'aktif' }).whereIn('table_id', idMejaSim).orderBy('waktu_duduk').orderBy('id').first();
  assert.ok(k, 'harus ada kunjungan aktif untuk diselesaikan');
  await db.transaction(async (trx) => {
    await trx('dining_sessions').where({ id: k.id }).update({ status: 'selesai', waktu_selesai: trx.fn.now() });
    await trx('tables')
      .where({ id: k.table_id })
      .orWhere({ gabung_dengan: k.table_id })
      .update({ status: 'kosong', gabung_dengan: null });
  });
};

/** Saran meja; kalau belum ada yang muat, selesaikan kunjungan terlama dulu (meja dibersihkan) */
const mejaUntuk = async (jumlahOrang) => {
  for (;;) {
    const saran = await harus(staf.get(`/tables/suggest?jumlah_orang=${jumlahOrang}`), 200, 'saran meja');
    if (saran.tipe !== 'waiting_list') return saran.meja.map((m) => m.id);
    await selesaikanKunjunganTerlama();
  }
};

test(`simulasi ${TOTAL} antrean berjalan tertib`, { timeout: 180_000 }, async () => {
  // ---------- 1. Pendaftaran ----------
  const daftarSemua = [];
  let n = 0;

  // Tamu booking didaftarkan PALING AWAL (mejanya belum siap), harus tetap dilayani setelah walk-in
  const booking = await db('bookings')
    .insert(
      Array.from({ length: JUMLAH.booking }, (_, i) => ({
        kode: `BK-SM${String(i).padStart(2, '0')}`,
        token: `simbooking${String(i).padStart(10, '0')}`,
        nama: `Booking ${i}`,
        no_hp: `62899922${String(900000 + i)}`,
        jumlah_orang: orang(i),
        waktu_booking: db.fn.now(),
      })),
    )
    .returning('id');
  for (let i = 0; i < booking.length; i += GELOMBANG) {
    const gelombang = booking.slice(i, i + GELOMBANG).map(({ id }) => harus(staf.post('/queue', { booking_id: id }), 201, 'booking masuk antrean'));
    daftarSemua.push(...(await Promise.all(gelombang)));
  }

  // Walk-in: QR pelanggan dan form manual bergantian, dikirim bersamaan per gelombang
  const permintaanWalkIn = [];
  for (let i = 0; i < JUMLAH.publik + JUMLAH.manual; i += 1) {
    n += 1;
    const body = { nama: `Tamu ${n}`, no_hp: hp(n), jumlah_orang: orang(n) };
    permintaanWalkIn.push(i % 2 === 0 ? { jalur: 'publik', body } : { jalur: 'manual', body });
  }
  for (let i = 0; i < permintaanWalkIn.length; i += GELOMBANG) {
    resetBatasPermintaan(); // di dunia nyata tiap pelanggan memakai HP sendiri (batas 5 per HP)
    const gelombang = permintaanWalkIn.slice(i, i + GELOMBANG).map(({ jalur, body }) =>
      jalur === 'publik'
        ? harus(request(app).post('/api/v1/public/queue').send(body), 201, 'daftar lewat QR')
        : harus(staf.post('/queue', body), 201, 'daftar manual'),
    );
    daftarSemua.push(...(await Promise.all(gelombang)));
  }

  assert.equal(daftarSemua.length, TOTAL);
  const nomor = daftarSemua.map((d) => d.nomor);
  assert.equal(new Set(nomor).size, TOTAL, 'nomor antrean tidak boleh kembar');

  // ---------- 2. Keadaan awal dashboard ----------
  const awal = await harus(staf.get('/queue'), 200, 'GET /queue');
  const kami = awal.items.filter((i) => i.no_hp.startsWith('62899922'));
  assert.equal(kami.length, TOTAL);
  assert.equal(awal.ringkasan.menunggu, awal.items.filter((i) => i.status === 'menunggu').length);
  const posisi = awal.items.filter((i) => i.status === 'menunggu').map((i) => i.posisi);
  assert.deepEqual(posisi, posisi.map((_, k) => k + 1), 'posisi 1..n tanpa lubang');

  // ---------- 3. Penerima tamu melayani sampai habis ----------
  const urutanDilayani = []; // sumber tiap antrean saat dipanggil
  const hasilAkhir = { duduk: 0, hadir_sebagian_lalu_duduk: 0, tidak_hadir: 0, lewat_5_menit: 0 };

  for (let langkah = 0; ; langkah += 1) {
    const { items } = await harus(staf.get('/queue'), 200, 'GET /queue');
    const menunggu = items.filter((i) => i.status === 'menunggu');
    if (menunggu.length === 0) break;
    assert.deepEqual(
      menunggu.map((i) => i.posisi),
      menunggu.map((_, k) => k + 1),
      `langkah ${langkah}: posisi harus 1..n`,
    );

    const pertama = menunggu[0];
    urutanDilayani.push(pertama.sumber);
    await harus(staf.patch(`/queue/${pertama.id}/status`, { status: 'dipanggil' }), 200, 'panggil');

    switch (langkah % 10) {
      case 6: {
        // Hadir sebagian: sebagian grup datang dulu, sisanya menyusul
        const datang = Math.max(1, pertama.jumlah_orang - 1);
        const meja = await mejaUntuk(datang);
        await harus(staf.post('/sessions', { table_ids: meja, jumlah_orang: datang, queue_entry_id: pertama.id }), 201, 'hadir sebagian');
        if (datang < pertama.jumlah_orang) {
          await harus(staf.patch(`/queue/${pertama.id}/status`, { status: 'duduk' }), 200, 'sisa grup datang');
          hasilAkhir.hadir_sebagian_lalu_duduk += 1;
        } else {
          hasilAkhir.duduk += 1; // grup 1 orang: "sebagian" = semua, langsung duduk
        }
        break;
      }
      case 7:
        await harus(staf.patch(`/queue/${pertama.id}/status`, { status: 'dilewati' }), 200, 'tidak hadir');
        hasilAkhir.tidak_hadir += 1;
        break;
      case 8: {
        // Tidak datang 5 menit: waktu panggil dimundurkan, lalu pengecek berkala berjalan
        await db('queue_entries').where({ id: pertama.id }).update({ waktu_dipanggil: db.raw("now() - interval '6 minutes'") });
        const dilewati = await lewatiAntreanKedaluwarsa();
        assert.ok(dilewati.some((e) => e.id === pertama.id), 'harus otomatis dilewati');
        hasilAkhir.lewat_5_menit += 1;
        break;
      }
      case 9:
        // Salah tekan: batal memanggil, posisinya kembali paling depan, lalu dipanggil ulang dan hadir
        await harus(staf.patch(`/queue/${pertama.id}/status`, { status: 'menunggu' }), 200, 'batal panggil');
        assert.equal(
          (await harus(staf.get('/queue'), 200, 'GET /queue')).items.find((i) => i.id === pertama.id).posisi,
          1,
          'setelah batal panggil kembali ke posisi 1',
        );
        await harus(staf.patch(`/queue/${pertama.id}/status`, { status: 'dipanggil' }), 200, 'panggil ulang');
      // falls through: lalu hadir
      default: {
        const meja = await mejaUntuk(pertama.jumlah_orang);
        await harus(
          staf.post('/sessions', { table_ids: meja, jumlah_orang: pertama.jumlah_orang, queue_entry_id: pertama.id }),
          201,
          'hadir',
        );
        hasilAkhir.duduk += 1;
      }
    }
  }

  // ---------- 4. Pemeriksaan akhir ----------
  assert.equal(urutanDilayani.length, TOTAL, 'setiap antrean dipanggil tepat satu kali (di luar panggil ulang)');
  const bookingPertama = urutanDilayani.indexOf('booking');
  const walkInTerakhir = urutanDilayani.lastIndexOf('walk_in');
  assert.ok(walkInTerakhir < bookingPertama, 'semua walk-in dilayani sebelum booking pertama');

  const akhir = await db('queue_entries').where('no_hp', 'like', '62899922%').select('status');
  const perStatus = akhir.reduce((s, { status }) => ({ ...s, [status]: (s[status] ?? 0) + 1 }), {});
  assert.deepEqual(Object.keys(perStatus).sort(), ['dilewati', 'duduk'], 'tidak ada antrean yang tertinggal aktif');
  assert.equal(perStatus.duduk, hasilAkhir.duduk + hasilAkhir.hadir_sebagian_lalu_duduk);
  assert.equal(perStatus.dilewati, hasilAkhir.tidak_hadir + hasilAkhir.lewat_5_menit);

  const mejaGanda = await db('dining_sessions')
    .where({ status: 'aktif' })
    .groupBy('table_id')
    .havingRaw('count(*) > 1')
    .select('table_id');
  assert.deepEqual(mejaGanda, [], 'satu meja tidak pernah punya dua kunjungan aktif');

  const terisiTanpaKunjungan = await db('tables as t')
    .where('t.nomor', 'like', 'SM%')
    .where('t.status', 'terisi')
    .whereNull('t.gabung_dengan')
    .whereNotExists(db('dining_sessions as k').whereRaw('k.table_id = t.id').where('k.status', 'aktif'))
    .select('t.nomor');
  assert.deepEqual(terisiTanpaKunjungan, [], 'setiap meja terisi punya kunjungan aktif');

  const bookingBelumHadir = await db('bookings').where('kode', 'like', 'BK-SM%').whereNot({ status: 'hadir' }).count('* as n');
  assert.equal(bookingBelumHadir[0].n, 0);

  console.log(`  simulasi ${TOTAL} antrean:`, JSON.stringify(hasilAkhir));
});
