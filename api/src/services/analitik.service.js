/**
 * Kelompok K: data penjualan lama dari CSV untuk analitik (docs/kontrak-api.md, usulan Devario 27 Nov 2026).
 *
 * Alur POST /analytics/upload:
 *   1. baca CSV (pemisah koma atau titik koma, BOM Excel boleh, urutan kolom bebas, kolom lain diabaikan)
 *   2. periksa setiap baris -> salah = ditolak dengan pesan per baris
 *   3. tanggal yang SEMUA barisnya benar -> data lama tanggal itu diganti data baru
 *      tanggal yang ada baris salahnya -> dilewati seluruhnya (data lama tetap), supaya data lengkap
 *      tidak diganti data yang kurang tanpa ada yang sadar
 *   4. menu yang tidak ada di daftar menu sekarang tetap disimpan, manager mendapat peringatan
 *
 * Upload berkas yang sama dua kali tidak menggandakan data (tanggalnya hanya diganti).
 */
import { parse } from 'csv-parse/sync';
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { hariIniWib } from '../utils/tanggal.js';

export const MAKS_BYTE_BERKAS = 5 * 1024 * 1024;
const MAKS_BARIS = 50000; // 58 ukuran menu x 730 hari = 42.340, masih muat
const MAKS_DAFTAR = 50; // kesalahan/peringatan yang dikirim balik; jumlah sebenarnya di *_total
const KOLOM_WAJIB = ['tanggal', 'nama_menu', 'nama_varian', 'jumlah', 'harga_satuan'];
const JUMLAH = { min: 1, maks: 10000 };
const HARGA = { min: 1, maks: 1000000 };
const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/;
const POLA_BULAT = /^\d{1,9}$/;

/** Spasi di awal/akhir dibuang, spasi ganda di tengah jadi satu */
const rapikan = (teks) => teks.trim().replace(/\s+/g, ' ');
const kunci = (teks) => rapikan(teks).toLowerCase();

const tanggalAda = (teks) => {
  if (!POLA_TANGGAL.test(teks)) return false;
  const waktu = new Date(`${teks}T00:00:00Z`);
  return !Number.isNaN(waktu.getTime()) && waktu.toISOString().slice(0, 10) === teks;
};

/** "2026-11-28" -> "2024-11-28" (batas 24 bulan) */
const mundurDuaTahun = (tanggal) => {
  const waktu = new Date(`${tanggal}T00:00:00Z`);
  waktu.setUTCFullYear(waktu.getUTCFullYear() - 2);
  return waktu.toISOString().slice(0, 10);
};

const bilangan = (teks, { min, maks }) => {
  if (!POLA_BULAT.test(teks)) return null;
  const n = Number(teks);
  return n >= min && n <= maks ? n : null;
};

/** Pemisah kolom dilihat dari baris judul: Excel berbahasa Indonesia menyimpan CSV dengan titik koma */
const pilihPemisah = (teks) => {
  const judul = teks.split(/\r?\n/, 1)[0];
  return judul.split(';').length > judul.split(',').length ? ';' : ',';
};

/**
 * Isi berkas -> daftar baris { baris, tanggal, nama_menu, nama_varian, jumlah, harga_satuan } (semua teks).
 * `baris` = nomor baris data (baris 1 = baris pertama setelah judul), sama dengan nomor baris di berkas - 1.
 */
export const bacaCsv = (isi) => {
  // TextDecoder membuang BOM UTF-8 di awal berkas (Excel menyimpan CSV dengan BOM)
  const teks = new TextDecoder('utf-8').decode(isi);
  // NUL tidak bisa disimpan PostgreSQL. Biasanya karena berkas disimpan Excel sebagai "Unicode Text" (UTF-16)
  if (teks.includes('\u0000')) {
    throw HttpError.badRequest('Berkas berisi karakter yang tidak didukung. Simpan ulang dari Excel sebagai "CSV UTF-8"');
  }
  let rekaman;
  try {
    rekaman = parse(teks, {
      delimiter: pilihPemisah(teks),
      bom: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true, // kolom kurang -> nilai kosong -> ditolak per baris, bukan seluruh berkas
      relax_quotes: true, // tanda kutip di tengah isian (Menu "Spesial") tidak menggagalkan seluruh berkas
      info: true,
    });
  } catch {
    throw HttpError.badRequest('Format CSV tidak sesuai');
  }
  if (rekaman.length === 0) throw HttpError.badRequest('Berkas CSV kosong');

  const judul = rekaman[0].record.map((k) => k.trim().toLowerCase());
  const hilang = KOLOM_WAJIB.filter((k) => !judul.includes(k));
  if (hilang.length > 0) throw HttpError.badRequest(`Kolom wajib tidak ada: ${hilang.join(', ')}`);
  const posisi = Object.fromEntries(KOLOM_WAJIB.map((k) => [k, judul.indexOf(k)]));

  const data = rekaman
    .slice(1)
    // Excel sering menyisakan baris kosong berisi pemisah saja (",,,,"), lewati
    .filter(({ record }) => record.some((nilai) => nilai !== ''))
    .map(({ record, info }) => ({
      baris: info.lines - 1,
      ...Object.fromEntries(KOLOM_WAJIB.map((k) => [k, record[posisi[k]] ?? ''])),
    }));
  if (data.length === 0) throw HttpError.badRequest('Berkas tidak berisi baris data');
  if (data.length > MAKS_BARIS) {
    throw HttpError.badRequest(`Berkas berisi ${data.length} baris, paling banyak ${MAKS_BARIS}. Bagi menjadi beberapa berkas`);
  }
  return data;
};

/** Daftar menu sekarang: nama menu (huruf kecil) -> { nama, varian: nama ukuran (huruf kecil) -> { nama, id } } */
const ambilKamusMenu = async () => {
  const baris = await db('menu_variants as v')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .select('m.nama as menu', 'v.nama as varian', 'v.id')
    // Urutan tetap (urutan varian dibuat), supaya daftar "pilihan" di pesan penolakan selalu sama
    .orderBy('v.id');
  const kamus = new Map();
  for (const b of baris) {
    if (!kamus.has(kunci(b.menu))) kamus.set(kunci(b.menu), { nama: b.menu, varian: new Map() });
    kamus.get(kunci(b.menu)).varian.set(kunci(b.varian), { nama: b.varian, id: b.id });
  }
  return kamus;
};

/**
 * Periksa satu baris. Hasil: { pesan, tanggal? } kalau salah, atau { data } kalau benar.
 * `tanggal` di hasil salah hanya diisi kalau tanggalnya sendiri benar, supaya tanggal itu bisa ditandai "dilewati".
 */
const periksaBaris = (b, { kamus, hariIni, batasLama }) => {
  const tanggal = b.tanggal.trim();
  if (!tanggalAda(tanggal)) return { pesan: 'Tanggal tidak valid, format YYYY-MM-DD, contoh 2026-01-03' };
  if (tanggal > hariIni) return { pesan: 'Tanggal belum terjadi' };
  if (tanggal < batasLama) return { pesan: 'Tanggal terlalu lama (paling lama 24 bulan ke belakang)' };
  const salah = (pesan) => ({ pesan, tanggal });

  const namaMenu = rapikan(b.nama_menu);
  if (namaMenu === '') return salah('Nama menu wajib diisi');
  if (namaMenu.length > 100) return salah('Nama menu paling panjang 100 karakter');
  let namaVarian = rapikan(b.nama_varian);
  if (namaVarian.length > 50) return salah('Nama varian paling panjang 50 karakter');

  const menu = kamus.get(kunci(namaMenu));
  let menuVariantId = null;
  if (menu) {
    if (namaVarian === '') {
      if (!menu.varian.has('reguler')) {
        const pilihan = [...menu.varian.values()].map((v) => v.nama).join(', ');
        return salah(`Varian wajib diisi untuk menu ${menu.nama} (pilihan: ${pilihan})`);
      }
      namaVarian = 'Reguler';
    }
    const varian = menu.varian.get(kunci(namaVarian));
    if (!varian) return salah(`Varian "${namaVarian}" tidak ada untuk menu ${menu.nama}`);
    menuVariantId = varian.id;
    namaVarian = varian.nama;
  } else if (namaVarian === '') {
    namaVarian = 'Reguler';
  }

  const jumlah = bilangan(b.jumlah.trim(), JUMLAH);
  if (jumlah === null) return salah(`Jumlah harus bilangan bulat ${JUMLAH.min} sampai ${JUMLAH.maks}`);
  const harga = bilangan(b.harga_satuan.trim(), HARGA);
  if (harga === null) return salah(`Harga satuan harus bilangan bulat ${HARGA.min} sampai ${HARGA.maks}, tanpa titik/koma`);

  return {
    data: {
      baris: b.baris,
      tanggal,
      nama_menu: menu ? menu.nama : namaMenu,
      nama_varian: namaVarian,
      menu_variant_id: menuVariantId,
      jumlah,
      harga_satuan: harga,
    },
  };
};

/** Nama berkas aman untuk disimpan: tanpa folder, tanpa karakter kontrol, maks 255 */
const rapikanNamaBerkas = (nama) => {
  const bersih = String(nama ?? '')
    .split(/[\\/]/)
    .pop()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 255);
  return bersih || 'tanpa-nama.csv';
};

export const unggahAnalitik = async ({ namaBerkas, isi, userId }) => {
  const baris = bacaCsv(isi);
  const hariIni = hariIniWib();
  const konteks = { kamus: await ambilKamusMenu(), hariIni, batasLama: mundurDuaTahun(hariIni) };

  const kesalahan = []; // { baris, pesan }
  const tanggalBermasalah = new Set();
  const benar = [];
  for (const b of baris) {
    const hasil = periksaBaris(b, konteks);
    if (hasil.data) {
      benar.push(hasil.data);
    } else {
      kesalahan.push({ baris: b.baris, pesan: hasil.pesan });
      if (hasil.tanggal) tanggalBermasalah.add(hasil.tanggal);
    }
  }

  // Baris ganda (tanggal + menu + varian sama) ditolak SEMUA: harga bisa beda, jadi tidak bisa ditebak mana yang benar
  const kelompok = new Map();
  for (const r of benar) {
    const k = `${r.tanggal}|${kunci(r.nama_menu)}|${kunci(r.nama_varian)}`;
    if (!kelompok.has(k)) kelompok.set(k, []);
    kelompok.get(k).push(r);
  }
  const unik = [];
  for (const grup of kelompok.values()) {
    if (grup.length === 1) {
      unik.push(grup[0]);
      continue;
    }
    const { tanggal, nama_menu: menu, nama_varian: varian } = grup[0];
    const nomor = grup.map((r) => r.baris).join(', ');
    for (const r of grup) {
      kesalahan.push({ baris: r.baris, pesan: `Data ganda untuk tanggal ${tanggal}, menu ${menu}, varian ${varian} (baris ${nomor})` });
    }
    tanggalBermasalah.add(tanggal);
  }
  kesalahan.sort((a, b) => a.baris - b.baris);

  const simpan = unik.filter((r) => !tanggalBermasalah.has(r.tanggal));
  const barisDilewati = unik.length - simpan.length;
  const tanggalDiterima = [...new Set(simpan.map((r) => r.tanggal))].sort();
  const tanggalDilewati = [...tanggalBermasalah].sort();

  if (simpan.length === 0) {
    throw HttpError.badRequest(
      'Tidak ada baris yang bisa diterima',
      kesalahan.slice(0, MAKS_DAFTAR).map((k) => ({ field: `baris ${k.baris}`, message: k.pesan })),
    );
  }

  // Menu tidak dikenal: tetap disimpan, beri tahu manager (satu peringatan per nama menu)
  const tidakDikenal = new Map();
  for (const r of simpan) {
    if (r.menu_variant_id === null) tidakDikenal.set(r.nama_menu, (tidakDikenal.get(r.nama_menu) ?? 0) + 1);
  }
  const peringatan = [...tidakDikenal]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([menu, n]) => `Menu "${menu}" tidak ada di daftar menu sekarang, tetap disimpan (${n} baris)`);

  const hasil = await db.transaction(async (trx) => {
    // Dua upload bersamaan diproses bergiliran, supaya penggantian tanggal tidak saling tabrak
    await trx.raw("SELECT pg_advisory_xact_lock(hashtext('analytics_rows.upload'))");

    const lama = await trx('analytics_rows')
      .distinct(trx.raw("to_char(tanggal, 'YYYY-MM-DD') as tanggal"))
      .whereRaw('tanggal = ANY(?::date[])', [tanggalDiterima]);
    await trx('analytics_rows').whereRaw('tanggal = ANY(?::date[])', [tanggalDiterima]).del();

    const [impor] = await trx('analytics_imports')
      .insert({
        nama_berkas: rapikanNamaBerkas(namaBerkas),
        diunggah_oleh: userId,
        baris_diterima: simpan.length,
        baris_ditolak: kesalahan.length,
        periode_mulai: tanggalDiterima[0],
        periode_selesai: tanggalDiterima.at(-1),
      })
      .returning(['id', 'nama_berkas']);

    // Semua baris dalam SATU perintah: tiap kolom dikirim sebagai satu array (unnest), jauh lebih cepat
    // daripada ribuan nilai satu per satu, dan tidak kena batas jumlah nilai per perintah PostgreSQL
    const kolom = (nama) => simpan.map((r) => r[nama]);
    await trx.raw(
      `INSERT INTO analytics_rows (import_id, tanggal, nama_menu, nama_varian, menu_variant_id, jumlah, harga_satuan)
       SELECT ?, * FROM unnest(?::date[], ?::text[], ?::text[], ?::bigint[], ?::int[], ?::int[])`,
      [
        impor.id,
        kolom('tanggal'),
        kolom('nama_menu'),
        kolom('nama_varian'),
        kolom('menu_variant_id'),
        kolom('jumlah'),
        kolom('harga_satuan'),
      ],
    );

    return { impor, tanggalDiganti: lama.map((r) => r.tanggal).sort() };
  });

  return {
    id: hasil.impor.id,
    berkas: hasil.impor.nama_berkas,
    baris_diterima: simpan.length,
    baris_ditolak: kesalahan.length,
    baris_dilewati: barisDilewati,
    tanggal_diterima: tanggalDiterima,
    tanggal_diganti: hasil.tanggalDiganti,
    tanggal_dilewati: tanggalDilewati,
    kesalahan_total: kesalahan.length,
    kesalahan: kesalahan.slice(0, MAKS_DAFTAR),
    peringatan_total: peringatan.length,
    peringatan: peringatan.slice(0, MAKS_DAFTAR),
  };
};

// ---------------------------------------------------------------------------------------------------------
// Lihat data: GET /analytics/uploads dan GET /analytics/uploads/:id (manager)
// ---------------------------------------------------------------------------------------------------------

const tanggalTeks = (kolom) => db.raw(`to_char(${kolom}, 'YYYY-MM-DD')`);

/**
 * Data satu upload. `jumlah_baris` dan `tanggal_terisi` dihitung SEKARANG: kalau tanggalnya sudah diganti
 * upload lain, angkanya berkurang. `baris_diterima`/`baris_ditolak` = hasil saat di-upload (tidak berubah).
 */
const kuerUpload = () =>
  db('analytics_imports as i')
    .leftJoin('users as u', 'u.id', 'i.diunggah_oleh')
    .leftJoin(
      db('analytics_rows')
        .select('import_id')
        .count('* as jumlah_baris')
        .countDistinct('tanggal as tanggal_terisi')
        .groupBy('import_id')
        .as('r'),
      'r.import_id',
      'i.id',
    )
    .select(
      'i.id',
      'i.nama_berkas as berkas',
      'u.nama as diunggah_oleh',
      'i.created_at as waktu_unggah',
      'i.baris_diterima',
      'i.baris_ditolak',
      tanggalTeks('i.periode_mulai').wrap('(', ') as periode_mulai'),
      tanggalTeks('i.periode_selesai').wrap('(', ') as periode_selesai'),
      db.raw('COALESCE(r.jumlah_baris, 0)::bigint as jumlah_baris'),
      db.raw('COALESCE(r.tanggal_terisi, 0)::bigint as tanggal_terisi'),
    );

/** GET /analytics/uploads: file yang pernah di-upload, terbaru dulu, per halaman */
export const daftarUpload = async ({ page, limit }) => {
  const [[{ total }], items] = await Promise.all([
    db('analytics_imports').count('* as total'),
    kuerUpload()
      .orderBy([
        { column: 'i.created_at', order: 'desc' },
        { column: 'i.id', order: 'desc' },
      ])
      .limit(limit)
      .offset((page - 1) * limit),
  ]);
  return { items, meta: { page, limit, total } };
};

/**
 * GET /analytics/uploads/:id: data satu upload + rincian per tanggal (yang datanya masih dari upload ini),
 * urut tanggal, per halaman (bawaan 30 tanggal pertama), filter dari/sampai opsional.
 */
export const rincianUpload = async (id, { dari, sampai, page, limit }) => {
  const upload = await kuerUpload().where('i.id', id).first();
  if (!upload) throw HttpError.notFound('Data upload tidak ditemukan');

  const baris = db('analytics_rows')
    .where('import_id', id)
    .modify((q) => {
      if (dari) q.where('tanggal', '>=', dari);
      if (sampai) q.where('tanggal', '<=', sampai);
    });
  const [[{ total }], tanggal] = await Promise.all([
    baris.clone().countDistinct('tanggal as total'),
    baris
      .clone()
      .select(
        tanggalTeks('tanggal').wrap('(', ') as tanggal'),
        db.raw('count(*)::bigint as jumlah_baris'),
        db.raw('sum(jumlah)::bigint as total_porsi'),
        // jumlah x harga bisa melebihi batas int (10000 x 1.000.000), jadi dihitung sebagai bigint
        db.raw('sum(jumlah::bigint * harga_satuan)::bigint as total_penjualan'),
      )
      .groupBy('tanggal')
      .orderBy('tanggal')
      .limit(limit)
      .offset((page - 1) * limit),
  ]);
  return { ...upload, tanggal, meta: { page, limit, total } };
};
