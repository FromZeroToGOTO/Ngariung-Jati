/**
 * Tes GET /internal/live-status (kontrak API kelompok J), dipanggil layanan AI dengan INTERNAL_API_KEY.
 *
 * Yang diuji:
 *   - tanpa kunci, kunci salah, atau kunci server kosong -> 401 "API key tidak valid"
 *   - bentuk data sesuai kontrak, angka antrean dan meja cocok dengan database, tanpa data pribadi
 *   - menu habis: `varian: null` kalau semua ukuran habis, nama varian kalau hanya sebagian
 *   - restoran tutup -> buka false dan estimasi null
 *   - aturan booking hari ini (fungsi murni, supaya tidak bergantung hari dan jam saat tes jalan)
 *
 * Data uji memakai nomor HP 62899933... dan menu berawalan "Uji LS", lalu dihapus di akhir. Pengaturan
 * asli disimpan lalu dikembalikan, jadi data laptopmu tidak berubah. Angka antrean diuji secara RELATIF.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.INTERNAL_API_KEY = 'kunci-internal-uji';
process.env.AI_SERVICE_API_KEY = 'kunci-ai-uji';

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db/knex.js');
const { env } = await import('../src/config/env.js');
const { PENGATURAN } = await import('../src/db/seeds/02_settings.js');
const { nilaiBookingHariIni } = await import('../src/services/status-langsung.service.js');

const app = createApp();
const ALAMAT = '/api/v1/internal/live-status';
const KUNCI = { 'X-API-Key': 'kunci-internal-uji' };
const PREFIX_HP = '62899933';
const PREFIX_MENU = 'Uji LS';
let simpananPengaturan = [];

const hapusDataUji = async () => {
  await db('queue_entries').where('no_hp', 'like', `${PREFIX_HP}%`).del();
  const idMenu = db('menu_items').where('nama', 'like', `${PREFIX_MENU}%`).select('id');
  await db('menu_variants').whereIn('menu_item_id', idMenu).del();
  await db('menu_items').where('nama', 'like', `${PREFIX_MENU}%`).del();
};

const isiPengaturan = async (ubahan = {}) => {
  await db('settings').del();
  await db('settings').insert(PENGATURAN.map((p) => ({ ...p, nilai: JSON.stringify(ubahan[p.kunci] ?? p.nilai) })));
};

const buatMenu = async (nama, { tersedia = true, aktif = true, varian }) => {
  const [menu] = await db('menu_items')
    .insert({ nama: `${PREFIX_MENU} ${nama}`, kategori: 'makanan', kelas_masak: 'normal', tersedia, aktif })
    .returning('id');
  await db('menu_variants').insert(
    varian.map((v) => ({ menu_item_id: menu.id, harga: 10000, nama: v.nama, tersedia: v.tersedia ?? true, aktif: v.aktif ?? true })),
  );
};

const ambil = async () => {
  const res = await request(app).get(ALAMAT).set(KUNCI);
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'success');
  return res.body.data;
};

before(async () => {
  await hapusDataUji();
  simpananPengaturan = await db('settings').select('*');
  await isiPengaturan({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '23:59' });
});

after(async () => {
  await hapusDataUji();
  await db('settings').del();
  if (simpananPengaturan.length > 0) {
    await db('settings').insert(simpananPengaturan.map((p) => ({ ...p, nilai: JSON.stringify(p.nilai) })));
  }
  await db.destroy();
});

test('tanpa kunci atau kunci salah: 401 API key tidak valid', async () => {
  for (const header of [{}, { 'X-API-Key': 'salah' }, { 'X-API-Key': '' }, { Authorization: 'Bearer kunci-internal-uji' }]) {
    const res = await request(app).get(ALAMAT).set(header);
    assert.equal(res.status, 401);
    assert.deepEqual(res.body, { status: 'fail', message: 'API key tidak valid' });
  }
});

test('kunci server kosong: semua ditolak, termasuk kiriman kosong', async () => {
  const asli = env.internalApiKey;
  env.internalApiKey = '';
  try {
    for (const header of [{}, { 'X-API-Key': '' }, KUNCI]) {
      assert.equal((await request(app).get(ALAMAT).set(header)).status, 401);
    }
  } finally {
    env.internalApiKey = asli;
  }
});

test('bentuk data sesuai kontrak dan angka meja cocok dengan database', async () => {
  const data = await ambil();
  assert.deepEqual(Object.keys(data).sort(), ['antrean', 'booking_hari_ini', 'meja', 'menu_habis', 'restoran', 'waktu']);
  assert.ok(!Number.isNaN(Date.parse(data.waktu)));
  assert.deepEqual(data.restoran, { buka: true, jam_buka: '00:00', jam_tutup: '23:59' });

  const [{ total, kosong }] = await db('tables')
    .where({ aktif: true })
    .select(db.raw('count(*)::int AS total'), db.raw("count(*) FILTER (WHERE status = 'kosong')::int AS kosong"));
  assert.equal(data.meja.total, total);
  assert.equal(data.meja.kosong, kosong);
  const area = Object.values(data.meja.per_area);
  assert.equal(area.reduce((s, a) => s + a.total, 0), total);
  assert.equal(area.reduce((s, a) => s + a.kosong, 0), kosong);
  assert.equal(Object.values(data.meja.kosong_per_kapasitas).reduce((s, n) => s + n, 0), kosong);

  const { estimasi_menit: estimasi } = data.antrean;
  assert.ok(Number.isInteger(estimasi.min) && Number.isInteger(estimasi.max) && estimasi.min <= estimasi.max);
  assert.equal(typeof data.booking_hari_ini.bisa_booking, 'boolean');
  assert.ok(Number.isInteger(data.booking_hari_ini.sisa_kuota));
});

test('antrean menunggu ikut terhitung, tanpa nama, nomor HP, atau token', async () => {
  const sebelum = (await ambil()).antrean;
  const buatEntri = (urut, jumlahOrang, status) => ({
    nomor: 9900 + urut,
    nama: `Tamu Rahasia ${urut}`,
    no_hp: `${PREFIX_HP}00000${urut}`,
    jumlah_orang: jumlahOrang,
    status,
    token: crypto.randomBytes(24).toString('base64url'),
    ...(status === 'dipanggil' && { waktu_dipanggil: db.fn.now() }),
  });
  const entri = [buatEntri(1, 5, 'menunggu'), buatEntri(2, 3, 'menunggu'), buatEntri(3, 7, 'dipanggil')];
  await db('queue_entries').insert(entri);

  const res = await request(app).get(ALAMAT).set(KUNCI);
  const { antrean } = res.body.data;
  assert.equal(antrean.grup_menunggu, sebelum.grup_menunggu + 2, 'yang sudah dipanggil tidak dihitung menunggu');
  assert.equal(antrean.orang_menunggu, sebelum.orang_menunggu + 8);

  const teks = JSON.stringify(res.body);
  for (const e of entri) {
    assert.ok(!teks.includes(e.nama) && !teks.includes(e.no_hp) && !teks.includes(e.token), 'tidak ada data pribadi');
  }
});

test('menu habis: semua ukuran habis -> varian null, sebagian -> nama varian', async () => {
  await buatMenu('Ditandai Habis', { tersedia: false, varian: [{ nama: 'Reguler' }] });
  await buatMenu('Sebagian', { varian: [{ nama: 'Sedang' }, { nama: 'Besar', tersedia: false }] });
  await buatMenu('Semua Varian', { varian: [{ nama: 'Sedang', tersedia: false }, { nama: 'Besar', tersedia: false }] });
  await buatMenu('Varian Nonaktif', {
    varian: [{ nama: 'Reguler' }, { nama: 'Lama', tersedia: false, aktif: false }],
  });
  await buatMenu('Tidak Dijual', { tersedia: false, aktif: false, varian: [{ nama: 'Reguler' }] });
  await buatMenu('Tersedia', { varian: [{ nama: 'Reguler' }] });

  const uji = (await ambil()).menu_habis.filter((m) => m.menu.startsWith(PREFIX_MENU));
  assert.deepEqual(uji, [
    { menu: `${PREFIX_MENU} Ditandai Habis`, varian: null },
    { menu: `${PREFIX_MENU} Sebagian`, varian: 'Besar' },
    { menu: `${PREFIX_MENU} Semua Varian`, varian: null },
  ]);
});

test('restoran tutup: buka false dan estimasi null', async () => {
  await isiPengaturan({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '00:01' });
  try {
    const data = await ambil();
    assert.equal(data.restoran.buka, false);
    assert.equal(data.antrean.estimasi_menit, null);
  } finally {
    await isiPengaturan({ 'restoran.jam_buka': '00:00', 'restoran.jam_tutup': '23:59' });
  }
});

test('booking hari ini: hari biasa, kuota, dan batas paling lambat', () => {
  const pengaturan = {
    'booking.jam_akhir': '17:00',
    'booking.maks_per_hari': 10,
    'booking.min_jam_sebelum': 6,
  };
  const cek = (ubah) => nilaiBookingHariIni({ hariBiasa: true, terpakai: 3, jamSekarang: '10:00', pengaturan, ...ubah });

  assert.deepEqual(cek({}), { bisa_booking: true, sisa_kuota: 7 });
  assert.deepEqual(cek({ jamSekarang: '11:00' }), { bisa_booking: true, sisa_kuota: 7 }, 'tepat 6 jam masih boleh');
  assert.deepEqual(cek({ jamSekarang: '11:01' }), { bisa_booking: false, sisa_kuota: 0 }, 'kurang dari 6 jam');
  assert.deepEqual(cek({ hariBiasa: false }), { bisa_booking: false, sisa_kuota: 0 }, 'Sabtu/Minggu');
  assert.deepEqual(cek({ terpakai: 10 }), { bisa_booking: false, sisa_kuota: 0 }, 'kuota penuh');
  assert.deepEqual(cek({ terpakai: 12 }), { bisa_booking: false, sisa_kuota: 0 }, 'kuota diturunkan manager');
  assert.deepEqual(
    cek({ pengaturan: { ...pengaturan, 'booking.maks_per_hari': 0 } }),
    { bisa_booking: false, sisa_kuota: 0 },
    'booking ditutup',
  );
});
