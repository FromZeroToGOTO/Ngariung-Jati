/**
 * Uji beban Sumping.ai: apakah pesanan tampil di Kitchen Display < 5 detik saat restoran ramai, dan sampai mana
 * server kuat. Skrip berpura-pura menjadi banyak HP pelanggan dan staf yang memakai API + Socket.IO sungguhan.
 *
 * Perintah (dari folder api):
 *   npm run uji-beban -- siapkan            buat data uji: meja LT01-LT27, menu "Uji LT", akun lt_*, 50 antrean
 *   npm run uji-beban -- jalankan A          hari ramai: 175 grup (700 orang) bergantian di 27 meja
 *   npm run uji-beban -- jalankan B          puncak serentak: 27 meja pesan di detik yang sama + 77 HP memantau
 *   npm run uji-beban -- jalankan C          cari batas: pesanan serentak 27, 54, 135, 270 (berhenti kalau lambat)
 *   npm run uji-beban -- bersihkan          hapus semua data uji
 *
 * Pilihan skenario A: --grup 175 --menit 15 (kedatangan grup disebar dalam sekian menit, puncak di tengah).
 *
 * Variabel lingkungan:
 *   BASE          alamat API, bawaan http://localhost:3000/api/v1 (di server: https://DOMAIN/api/v1)
 *   DATABASE_URL  hanya untuk siapkan/bersihkan (dibaca dari api/.env di laptop)
 *
 * `siapkan` menulis scripts/.uji-beban-data.json (QR meja, id menu, akun + password acak) yang dipakai `jalankan`.
 * Hasil ditulis ke scripts/hasil/uji-beban-<skenario>-<waktu>.md. Keduanya tidak di-commit (.gitignore).
 *
 * JANGAN dijalankan saat server sedang dipakai demo: data uji ikut terlihat di layar staf selama tes.
 * Survei dikirim tanpa komentar, jadi tidak memakai kuota layanan AI (Groq).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const FILE_DATA = path.join(DIR, '.uji-beban-data.json');
const DIR_HASIL = path.join(DIR, 'hasil');
const BASE = (process.env.BASE ?? 'http://localhost:3000/api/v1').replace(/\/$/, '');
const ORIGIN = new URL(BASE).origin;
const JUMLAH_MEJA = 27;
const JUMLAH_ANTREAN = 50;
const PREFIX_HP = '62899988';
const TARGET_KDS_MS = 5000;
const AKUN = { penerima: 'penerima_tamu', waiters: 'waiters', dapur: 'dapur', kasir: 'kasir' };

const tidur = (ms) => new Promise((selesai) => setTimeout(selesai, ms));
const acak = (min, maks) => min + Math.random() * (maks - min);
const acakBulat = (min, maks) => Math.floor(acak(min, maks + 1));
const pilih = (daftar) => daftar[Math.floor(Math.random() * daftar.length)];

// ------------------------------------------------------------------ siapkan / bersihkan (lewat database)

const bukaDatabase = async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL belum diisi (di laptop dibaca dari api/.env; di server jalankan di dalam jaringan Docker)');
  }
  const { default: pg } = await import('pg');
  const klien = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await klien.connect();
  return klien;
};

const hapusDataUji = async (q) => {
  const idMeja = "SELECT id FROM tables WHERE nomor LIKE 'LT%'";
  const idKunjungan = `SELECT id FROM dining_sessions WHERE table_id IN (${idMeja})`;
  const idTagihan = `SELECT id FROM bills WHERE dining_session_id IN (${idKunjungan})`;
  const idPesanan = `SELECT id FROM orders WHERE dining_session_id IN (${idKunjungan})`;
  await q(`DELETE FROM payments WHERE bill_id IN (${idTagihan})`);
  await q(`DELETE FROM bills WHERE id IN (${idTagihan})`);
  await q(`DELETE FROM surveys WHERE dining_session_id IN (${idKunjungan})`);
  await q(`DELETE FROM order_items WHERE order_id IN (${idPesanan})`);
  await q(`DELETE FROM orders WHERE id IN (${idPesanan})`);
  await q(`DELETE FROM dining_sessions WHERE table_id IN (${idMeja})`);
  await q(`DELETE FROM queue_entries WHERE no_hp LIKE '${PREFIX_HP}%'`);
  await q("DELETE FROM tables WHERE nomor LIKE 'LT%'");
  await q("DELETE FROM menu_variants WHERE menu_item_id IN (SELECT id FROM menu_items WHERE nama LIKE 'Uji LT%')");
  await q("DELETE FROM menu_items WHERE nama LIKE 'Uji LT%'");
  await q("DELETE FROM users WHERE username LIKE 'lt\\_%'");
};

const siapkan = async () => {
  const { default: bcrypt } = await import('bcryptjs');
  const klien = await bukaDatabase();
  const q = async (sql, nilai = []) => (await klien.query(sql, nilai)).rows;
  try {
    await q('BEGIN');
    await hapusDataUji(q);

    const password = crypto.randomBytes(12).toString('base64url');
    const hash = await bcrypt.hash(password, 10);
    const akun = {};
    for (const [kunci, peran] of Object.entries(AKUN)) {
      const username = `lt_${kunci}`;
      await q('INSERT INTO users (nama, username, password_hash, peran) VALUES ($1, $2, $3, $4)', [`Uji Beban ${kunci}`, username, hash, peran]);
      akun[kunci] = username;
    }

    const meja = [];
    for (let i = 1; i <= JUMLAH_MEJA; i += 1) {
      const [m] = await q(
        "INSERT INTO tables (nomor, area, kapasitas, qr_token) VALUES ($1, 'indoor', 4, $2) RETURNING id, nomor, qr_token",
        [`LT${String(i).padStart(2, '0')}`, crypto.randomBytes(16).toString('base64url')],
      );
      meja.push(m);
    }

    const varian = [];
    for (const [nama, harga] of [['Nasi', 5000], ['Ayam Bakar', 30000], ['Nila Goreng', 50000], ['Karedok', 15000], ['Es Teh', 5000]]) {
      const [m] = await q("INSERT INTO menu_items (nama, kategori, kelas_masak) VALUES ($1, 'makanan', 'normal') RETURNING id", [`Uji LT ${nama}`]);
      const [v] = await q("INSERT INTO menu_variants (menu_item_id, nama, harga) VALUES ($1, 'Reguler', $2) RETURNING id", [m.id, harga]);
      varian.push(v.id);
    }

    // Antrean "menunggu" yang statusnya dipantau HP pelanggan (skenario B). Langsung ke database: tidak
    // tergantung jam buka dan batas 5 daftar / 10 menit per perangkat
    const antrean = [];
    for (let i = 1; i <= JUMLAH_ANTREAN; i += 1) {
      const [a] = await q(
        `INSERT INTO queue_entries (nomor, nama, no_hp, jumlah_orang, token)
         VALUES ($1, $2, $3, 4, $4) RETURNING token`,
        [9700 + i, `Uji Beban ${i}`, `${PREFIX_HP}${String(i).padStart(4, '0')}`, crypto.randomBytes(24).toString('base64url')],
      );
      antrean.push(a.token);
    }
    await q('COMMIT');

    fs.writeFileSync(FILE_DATA, JSON.stringify({ dibuat: new Date().toISOString(), password, akun, meja, varian, antrean }, null, 2));
    console.log(`Data uji siap: ${JUMLAH_MEJA} meja LT, ${varian.length} menu, ${Object.keys(akun).length} akun, ${JUMLAH_ANTREAN} antrean.`);
    console.log(`Ditulis ke ${FILE_DATA}`);
  } catch (err) {
    await q('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await klien.end();
  }
};

const bersihkan = async () => {
  const klien = await bukaDatabase();
  const q = async (sql) => (await klien.query(sql)).rows;
  try {
    await q('BEGIN');
    await hapusDataUji(q);
    await q('COMMIT');
  } catch (err) {
    await q('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await klien.end();
  }
  fs.rmSync(FILE_DATA, { force: true });
  console.log('Data uji beban sudah dihapus.');
};

// ------------------------------------------------------------------ pengukuran

const catatan = new Map(); // label -> { ms: [], status: Map<kode, jumlah> }
const kds = { ms: [], hilang: 0 };

const persentil = (angka, p) => {
  if (angka.length === 0) return null;
  const urut = [...angka].sort((a, b) => a - b);
  return urut[Math.min(urut.length - 1, Math.ceil((p / 100) * urut.length) - 1)];
};
const bulat = (ms) => (ms === null ? '-' : String(Math.round(ms)));

const catat = (label, ms, kode) => {
  if (!catatan.has(label)) catatan.set(label, { ms: [], status: new Map() });
  const c = catatan.get(label);
  c.ms.push(ms);
  c.status.set(kode, (c.status.get(kode) ?? 0) + 1);
};

/** Panggil API dan catat waktunya. Mengembalikan { kode, data, mulai } (tidak melempar error) */
const panggil = async (label, metode, jalur, { token, body } = {}) => {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const mulai = performance.now();
  let kode = 0;
  let data = null;
  try {
    const res = await fetch(`${BASE}${jalur}`, {
      method: metode,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    kode = res.status;
    data = await res.json().catch(() => null);
  } catch {
    kode = 'gagal';
  }
  catat(label, performance.now() - mulai, kode);
  return { kode, data, mulai };
};

const harus = (hasil, kode, keterangan) => {
  if (hasil.kode !== kode) throw new Error(`${keterangan}: dapat ${hasil.kode} ${hasil.data?.message ?? ''}`);
  return hasil.data.data;
};

// ------------------------------------------------------------------ layar dapur (Socket.IO)

const waktuKartu = new Map(); // id pesanan -> waktu kartu sampai di layar dapur
const penungguKartu = new Map();
const semuaSoket = [];

const sambungSoket = async (auth) => {
  const { io } = await import('socket.io-client');
  return new Promise((selesai, gagal) => {
    const s = io(ORIGIN, { auth, transports: ['websocket'], reconnection: false, forceNew: true, timeout: 15_000 });
    semuaSoket.push(s);
    s.once('connect', () => selesai(s));
    s.once('connect_error', gagal);
  });
};

const bukaLayarDapur = async (token) => {
  const layar = await sambungSoket({ token });
  layar.on('pesanan:baru', (kartu) => {
    const t = performance.now();
    waktuKartu.set(kartu.id, t);
    penungguKartu.get(kartu.id)?.(t);
  });
};

/** Tunggu kartu pesanan `id` sampai di layar dapur; catat lamanya sejak pelanggan menekan "Pesan" */
const tungguKartu = (id, mulai) =>
  new Promise((selesai) => {
    const simpan = (t) => {
      penungguKartu.delete(id);
      kds.ms.push(t - mulai);
      selesai(true);
    };
    if (waktuKartu.has(id)) return simpan(waktuKartu.get(id));
    const pewaktu = setTimeout(() => {
      penungguKartu.delete(id);
      kds.hilang += 1;
      selesai(false);
    }, 30_000);
    penungguKartu.set(id, (t) => {
      clearTimeout(pewaktu);
      simpan(t);
    });
  });

// ------------------------------------------------------------------ alur restoran

let data;
const tiket = {};

const masuk = async () => {
  if (!fs.existsSync(FILE_DATA)) throw new Error(`Jalankan dulu: npm run uji-beban -- siapkan (file ${FILE_DATA} belum ada)`);
  data = JSON.parse(fs.readFileSync(FILE_DATA, 'utf8'));
  for (const [kunci, username] of Object.entries(data.akun)) {
    const mfa = data.mfa?.[username] ?? {};
    const hasil = await panggil('login', 'POST', '/auth/login', {
      body: { username, password: data.password, ...(mfa.perangkat_token && { perangkat_token: mfa.perangkat_token }) },
    });
    const isi = harus(hasil, 200, `login ${username}`);
    if (isi.token) {
      tiket[kunci] = isi.token;
      continue;
    }
    // Kasir ber-MFA lewat email (9 Des): skrip tidak bisa membaca email, jadi kasir uji dibuatkan "perangkat
    // diingat 12 jam" langsung di database (sama seperti kasir yang sudah memasukkan kode di awal shift),
    // lalu login lagi dengan token perangkat itu. Hash sama dengan auth.service.js (HMAC JWT_SECRET).
    const tokenBaru = crypto.randomBytes(32).toString('base64url');
    const q = await bukaDatabase();
    try {
      const { rows } = await q.query('SELECT id FROM users WHERE username = $1', [username]);
      await q.query("UPDATE users SET email = $2 WHERE id = $1 AND email IS NULL", [rows[0].id, `${username}@uji-beban.local`]);
      await q.query("INSERT INTO mfa_perangkat (user_id, token_hash, kedaluwarsa) VALUES ($1, $2, now() + interval '12 hours')", [
        rows[0].id,
        crypto.createHmac('sha256', process.env.JWT_SECRET).update(tokenBaru).digest('hex'),
      ]);
    } finally {
      await q.end();
    }
    const ulang = await panggil('login', 'POST', '/auth/login', {
      body: { username, password: data.password, perangkat_token: tokenBaru },
    });
    tiket[kunci] = harus(ulang, 200, `login ${username} (perangkat diingat)`).token;
    data.mfa = { ...data.mfa, [username]: { perangkat_token: tokenBaru } };
    fs.writeFileSync(FILE_DATA, JSON.stringify(data, null, 2));
  }
  await bukaLayarDapur(tiket.dapur);
};

const isiPesanan = () =>
  Array.from({ length: acakBulat(1, 3) }, () => ({ menu_variant_id: pilih(data.varian), jumlah: acakBulat(1, 3) })).filter(
    (item, i, semua) => semua.findIndex((x) => x.menu_variant_id === item.menu_variant_id) === i,
  );

/** Riwayat pesanan QR per meja: batas server 5 pesanan / 5 menit per meja; lewat itu dicatat waiters */
const pesananQrMeja = new Map();
const qrMasihBoleh = (meja) => {
  const sekarang = Date.now();
  const riwayat = (pesananQrMeja.get(meja.id) ?? []).filter((t) => sekarang - t < 5 * 60_000);
  pesananQrMeja.set(meja.id, riwayat);
  return riwayat.length < 5;
};

/** Pelanggan (atau waiters) memesan, lalu dapur memasak dan waiters menyajikan. Selesai saat pesanan disajikan */
const pesanDanSajikan = async (k, { lewatWaiters = false, jedaMasak = [15_000, 40_000] } = {}) => {
  const qr = !lewatWaiters && qrMasihBoleh(k.meja);
  let hasil;
  if (qr) {
    pesananQrMeja.get(k.meja.id).push(Date.now());
    hasil = await panggil('pesan dari QR meja', 'POST', `/public/tables/${k.meja.qr_token}/orders`, { body: { items: isiPesanan() } });
  } else {
    hasil = await panggil('pesan lewat waiters', 'POST', '/orders', { token: tiket.waiters, body: { dining_session_id: k.id, items: isiPesanan() } });
  }
  if (hasil.kode !== 201) return false;
  const id = hasil.data.data.id;
  await tungguKartu(id, hasil.mulai);

  await tidur(acak(...jedaMasak) / 3);
  await panggil('dapur: dimasak', 'PATCH', `/orders/${id}/status`, { token: tiket.dapur, body: { status: 'dimasak' } });
  await tidur((acak(...jedaMasak) * 2) / 3);
  await panggil('dapur: siap saji', 'PATCH', `/orders/${id}/status`, { token: tiket.dapur, body: { status: 'siap_saji' } });
  await tidur(acak(1000, 4000));
  await panggil('waiters: disajikan', 'PATCH', `/orders/${id}/status`, { token: tiket.waiters, body: { status: 'disajikan' } });
  return true;
};

/** Penerima tamu mendudukkan grup; HP pelanggan membuka halaman kunjungan dan tersambung real-time */
const dudukkan = async (meja, jumlahOrang) => {
  const hasil = await panggil('dudukkan tamu', 'POST', '/sessions', { token: tiket.penerima, body: { table_ids: [meja.id], jumlah_orang: jumlahOrang } });
  const k = { ...harus(hasil, 201, `dudukkan di ${meja.nomor}`), meja };
  const hp = await sambungSoket({});
  await new Promise((selesai) => hp.emit('join', { tipe: 'kunjungan', token: k.token }, selesai));
  k.hp = hp;
  return k;
};

/** HP pelanggan memuat ulang halaman kunjungan tiap `jedaMs` sampai dihentikan */
const pantauKunjungan = (k, jedaMs) => {
  let jalan = true;
  (async () => {
    while (jalan) {
      await panggil('HP: halaman kunjungan', 'GET', `/public/sessions/${k.token}`);
      await tidur(jedaMs);
    }
  })();
  return () => {
    jalan = false;
  };
};

/** Minta tagihan, tamu bayar QRIS lalu kasir konfirmasi, survei (tanpa komentar), selesai, meja dibersihkan */
const tutupKunjungan = async (k) => {
  const tagihan = harus(
    await panggil('minta tagihan', 'POST', `/public/sessions/${k.token}/bill`, { body: { metode_split: 'tidak_dibagi' } }),
    201,
    `tagihan ${k.meja.nomor}`,
  );
  for (const b of tagihan.bagian) {
    await panggil('tamu: sudah bayar QRIS', 'POST', `/public/sessions/${k.token}/payments/${b.id}/confirm`);
    await panggil('kasir: konfirmasi QRIS', 'PATCH', `/payments/${b.id}/pay`, { token: tiket.kasir, body: { metode: 'qris_simulasi' } });
  }
  await panggil('isi survei', 'POST', `/public/sessions/${k.token}/survey`, { body: { rating: acakBulat(3, 5) } });
  await panggil('kasir: selesai', 'PATCH', `/sessions/${k.id}/finish`, { token: tiket.kasir });
  k.hp.disconnect();
  await panggil('meja dibersihkan', 'PATCH', `/tables/${k.meja.id}/status`, { token: tiket.penerima, body: { status: 'kosong' } });
};

// ------------------------------------------------------------------ skenario

/** A. Hari ramai: grup datang tersebar (puncak di tengah), menunggu meja kosong, lalu satu kunjungan penuh */
const skenarioA = async ({ grup = 175, menit = 15 }) => {
  const mejaKosong = [...data.meja];
  const menungguMeja = [];
  const ambilMeja = () =>
    mejaKosong.length > 0 ? Promise.resolve(mejaKosong.shift()) : new Promise((selesai) => menungguMeja.push(selesai));
  const kembalikanMeja = (meja) => (menungguMeja.length > 0 ? menungguMeja.shift()(meja) : mejaKosong.push(meja));

  const satuGrup = async () => {
    const meja = await ambilMeja();
    try {
      const k = await dudukkan(meja, acakBulat(2, 4));
      const berhenti = pantauKunjungan(k, 10_000);
      const pesanan = [pesanDanSajikan(k)];
      if (Math.random() < 0.6) pesanan.push(tidur(acak(10_000, 30_000)).then(() => pesanDanSajikan(k)));
      await Promise.all(pesanan);
      await tidur(acak(15_000, 30_000)); // makan
      berhenti();
      await tutupKunjungan(k);
    } catch (err) {
      console.error(`  ! ${meja.nomor}: ${err.message}`);
    } finally {
      kembalikanMeja(meja);
    }
  };

  // Waktu datang: segitiga (dua angka acak dijumlah) -> ramai di tengah, seperti jam makan siang
  const datang = Array.from({ length: grup }, () => ((Math.random() + Math.random()) / 2) * menit * 60_000).sort((a, b) => a - b);
  const mulai = Date.now();
  let selesai = 0;
  const laporan = setInterval(() => {
    console.log(`  ${Math.round((Date.now() - mulai) / 1000)} dtk: ${selesai}/${grup} grup selesai, ${data.meja.length - mejaKosong.length} meja terpakai, ${menungguMeja.length} grup menunggu meja`);
  }, 30_000);
  await Promise.all(
    datang.map(async (t) => {
      await tidur(t);
      await satuGrup();
      selesai += 1;
    }),
  );
  clearInterval(laporan);
  return `${grup} grup (±${grup * 4} orang) datang dalam ${menit} menit, ${JUMLAH_MEJA} meja bergantian`;
};

/** B. Puncak serentak: semua meja terisi, 77 HP memantau, lalu 27 meja memesan di detik yang sama */
const skenarioB = async () => {
  const kunjungan = await Promise.all(data.meja.map((m) => dudukkan(m, 4)));
  const berhenti = [
    ...kunjungan.map((k) => pantauKunjungan(k, 2000)),
    ...data.antrean.map((token) => {
      let jalan = true;
      (async () => {
        while (jalan) {
          await panggil('HP: status antrean', 'GET', `/public/queue/${token}`);
          await tidur(2000);
        }
      })();
      return () => {
        jalan = false;
      };
    }),
  ];
  await Promise.all(kunjungan.map(() => panggil('HP: buka menu', 'GET', '/public/menu')));
  await tidur(5000);
  console.log('  27 meja memesan bersamaan...');
  await Promise.all(kunjungan.map((k) => pesanDanSajikan(k, { jedaMasak: [3000, 9000] })));
  await tidur(5000);
  berhenti.forEach((f) => f());
  await Promise.all(kunjungan.map(tutupKunjungan));
  return `${JUMLAH_MEJA} meja memesan di detik yang sama, ${JUMLAH_MEJA + JUMLAH_ANTREAN} HP memuat ulang tiap 2 detik`;
};

/** C. Cari batas: pesanan serentak dinaikkan bertahap. Berhenti kalau 95% kartu > 5 detik atau error > 1% */
const skenarioC = async () => {
  const kunjungan = await Promise.all(data.meja.map((m) => dudukkan(m, 4)));
  const tingkat = [];
  for (const kali of [1, 2, 5, 10]) {
    const awalKds = kds.ms.length;
    const awalHilang = kds.hilang;
    const jumlah = JUMLAH_MEJA * kali;
    console.log(`  ${jumlah} pesanan serentak...`);
    const hasil = await Promise.all(
      Array.from({ length: jumlah }, (_, i) => pesanDanSajikan(kunjungan[i % JUMLAH_MEJA], { lewatWaiters: true, jedaMasak: [1000, 3000] })),
    );
    const gagal = hasil.filter((h) => !h).length + (kds.hilang - awalHilang);
    const p95 = persentil(kds.ms.slice(awalKds), 95);
    tingkat.push({ jumlah, p95, gagal });
    console.log(`    95% kartu sampai dalam ${bulat(p95)} ms, gagal ${gagal}`);
    if (p95 > TARGET_KDS_MS || gagal / jumlah > 0.01) break;
    await tidur(3000);
  }
  await Promise.all(kunjungan.map(tutupKunjungan));
  return [
    'Pesanan serentak lewat waiters (tanpa batas 5 pesanan per meja), dinaikkan bertahap:',
    '',
    '| Pesanan serentak | 95% kartu sampai dalam (ms) | Gagal |',
    '|---|---|---|',
    ...tingkat.map((t) => `| ${t.jumlah} | ${bulat(t.p95)} | ${t.gagal} |`),
  ].join('\n');
};

// ------------------------------------------------------------------ laporan

const tulisLaporan = (skenario, keterangan, durasiMs) => {
  const baris = [...catatan].map(([label, c]) => {
    const status = [...c.status].map(([k, n]) => `${k}×${n}`).join(' ');
    return `| ${label} | ${c.ms.length} | ${bulat(persentil(c.ms, 50))} | ${bulat(persentil(c.ms, 95))} | ${bulat(persentil(c.ms, 99))} | ${bulat(Math.max(...c.ms))} | ${status} |`;
  });
  const bawahTarget = kds.ms.filter((ms) => ms < TARGET_KDS_MS).length;
  const persen = kds.ms.length + kds.hilang > 0 ? ((bawahTarget / (kds.ms.length + kds.hilang)) * 100).toFixed(1) : '-';
  const teks = [
    `# Hasil uji beban: skenario ${skenario}`,
    '',
    `- Waktu: ${new Date().toISOString()} · Lama: ${(durasiMs / 1000).toFixed(0)} detik`,
    `- Server: ${BASE}`,
    `- Skenario: ${keterangan.split('\n')[0]}`,
    '',
    '## Pesanan sampai di Kitchen Display (target < 5 detik)',
    '',
    `Dari pelanggan menekan "Pesan" sampai kartu muncul di layar dapur (Socket.IO).`,
    '',
    '| Pesanan | 50% | 95% | 99% | Paling lama | Tidak sampai | < 5 detik |',
    '|---|---|---|---|---|---|---|',
    `| ${kds.ms.length} | ${bulat(persentil(kds.ms, 50))} ms | ${bulat(persentil(kds.ms, 95))} ms | ${bulat(persentil(kds.ms, 99))} ms | ${bulat(kds.ms.length ? Math.max(...kds.ms) : null)} ms | ${kds.hilang} | ${persen}% |`,
    '',
    ...(keterangan.includes('\n') ? [keterangan.split('\n').slice(1).join('\n').trim(), ''] : []),
    '## Waktu jawab API (ms)',
    '',
    '| Langkah | Jumlah | 50% | 95% | 99% | Paling lama | Kode jawaban |',
    '|---|---|---|---|---|---|---|',
    ...baris,
    '',
  ].join('\n');
  fs.mkdirSync(DIR_HASIL, { recursive: true });
  const file = path.join(DIR_HASIL, `uji-beban-${skenario}-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
  fs.writeFileSync(file, teks);
  console.log(`\n${teks}\nDisimpan di ${file}`);
};

// ------------------------------------------------------------------ utama

const ambilPilihan = (nama, bawaan) => {
  const i = process.argv.indexOf(`--${nama}`);
  return i > -1 ? Number(process.argv[i + 1]) : bawaan;
};

const [perintah, skenario] = process.argv.slice(2);
try {
  if (perintah === 'siapkan') await siapkan();
  else if (perintah === 'bersihkan') await bersihkan();
  else if (perintah === 'jalankan' && ['A', 'B', 'C'].includes(skenario)) {
    console.log(`Uji beban skenario ${skenario} ke ${BASE}`);
    await masuk();
    const mulai = Date.now();
    const jalankan = { A: () => skenarioA({ grup: ambilPilihan('grup', 175), menit: ambilPilihan('menit', 15) }), B: skenarioB, C: skenarioC };
    const keterangan = await jalankan[skenario]();
    tulisLaporan(skenario, keterangan, Date.now() - mulai);
  } else {
    console.log('Pakai: npm run uji-beban -- siapkan | jalankan A|B|C [--grup 175 --menit 15] | bersihkan');
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`Gagal: ${err.message}`);
  process.exitCode = 1;
} finally {
  for (const s of semuaSoket) s.disconnect();
}
