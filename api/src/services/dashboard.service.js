/**
 * Dashboard manager (kontrak API kelompok K; arti dan rumus setiap angka: docs/metrik-dashboard.md).
 *
 *   GET  /dashboard/manager?tanggal=   angka satu hari (WIB). Rata-rata tanpa data = null, okupansi = saat ini
 *   GET  /dashboard/forecast?tanggal=  prediksi kepadatan per jam (AI /ai/crowd-forecast, 10 detik)
 *   POST /dashboard/simulate           simulasi "bagaimana jika" (AI /ai/simulate, 15 detik)
 *
 * "Fitur AI tidak pernah membuat endpoint gagal": prediksi -> cadangan rata-rata hari yang sama 4 minggu terakhir
 * (data kurang -> tersedia: false); simulasi -> 200 dengan tersedia: false.
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { hariIniWib } from '../utils/tanggal.js';
import { bacaPengaturan } from './settings.service.js';

const BATAS_TERLAMBAT_BAWAAN = 45;
const BATAS_WAKTU_PREDIKSI_MS = 10_000;
const BATAS_WAKTU_SIMULASI_MS = 15_000;
const HARI_RIWAYAT_PREDIKSI = 8 * 7;
const MINGGU_CADANGAN = 4;
const MIN_MINGGU_CADANGAN = 2;
const HARI_KONDISI_SIMULASI = 28;
const LAMA_DUDUK_BAWAAN = 60;
const ORANG_PER_GRUP_BAWAAN = 3.5;
const HARI_MS = 24 * 60 * 60 * 1000;

const tanggalWib = (kolom) => `(${kolom} AT TIME ZONE 'Asia/Jakarta')::date`;
const jamWib = (kolom) => `extract(hour FROM ${kolom} AT TIME ZONE 'Asia/Jakarta')::int`;
const keAngka = (nilai) => (nilai === null || nilai === undefined ? null : Number(nilai));
const satuDesimal = (nilai) => (nilai === null || nilai === undefined ? null : Math.round(Number(nilai) * 10) / 10);
const labelJam = (jam) => `${String(jam).padStart(2, '0')}:00`;
const geserTanggal = (tanggal, hari) => new Date(Date.parse(`${tanggal}T00:00:00Z`) + hari * HARI_MS).toISOString().slice(0, 10);

/** Jam buka sampai sebelum jam tutup, dari pengaturan: 09:00-18:00 -> [9, 10, ..., 17] (selalu ada, juga yang nol) */
const daftarJamBuka = (pengaturan) => {
  const [jamBuka] = String(pengaturan['restoran.jam_buka'] ?? '09:00').split(':').map(Number);
  const [jamTutup, menitTutup] = String(pengaturan['restoran.jam_tutup'] ?? '18:00').split(':').map(Number);
  const awal = Number.isInteger(jamBuka) ? jamBuka : 9;
  const akhir = Number.isInteger(jamTutup) ? jamTutup + (menitTutup > 0 ? 1 : 0) : 18; // tutup 17:30 -> jam 17 ikut
  return Array.from({ length: Math.max(0, akhir - awal) }, (_, i) => awal + i);
};

const panggilAi = async (jalur, body, batasMs) => {
  const res = await fetch(`${env.aiServiceUrl}${jalur}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': env.aiServiceApiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(batasMs),
  });
  if (!res.ok) throw new Error(`layanan AI menjawab ${res.status}`);
  return res.json();
};

// ------------------------------------------------------------------ GET /dashboard/manager

/**
 * Angka satu tanggal (WIB). Bentuk jawaban = kontrak + `meja.terpakai`/`meja.total` (untuk kartu "x dari y meja").
 * Okupansi dihitung dari MEJA yang sedang terisi (meja gabungan ikut), bukan dari jumlah kunjungan.
 */
export const dashboardManager = async (tanggal) => {
  const pengaturan = await bacaPengaturan();
  const batas = Number(pengaturan['dapur.batas_terlambat_menit']);
  const batasTerlambat = Number.isInteger(batas) && batas > 0 ? batas : BATAS_TERLAMBAT_BAWAAN;
  const jam = daftarJamBuka(pengaturan);

  const [kunjungan, antrean, dapur, meja, pendapatan, menuTerlaris, survei, datang, menunggu] = await Promise.all([
    db('dining_sessions')
      .whereRaw(`${tanggalWib('waktu_duduk')} = ?`, [tanggal])
      .first(
        db.raw('count(*)::int AS grup'),
        db.raw('coalesce(sum(jumlah_orang), 0)::int AS orang'),
        db.raw('round(sum(jumlah_orang)::numeric / nullif(count(*), 0), 1) AS rata_rata_per_grup'),
      ),
    db('queue_entries')
      .where({ tanggal })
      .first(
        db.raw('count(*)::int AS total_daftar'),
        db.raw("count(*) FILTER (WHERE status IN ('duduk', 'hadir_sebagian'))::int AS duduk"),
        db.raw("count(*) FILTER (WHERE status = 'dilewati')::int AS dilewati"),
        db.raw("count(*) FILTER (WHERE status = 'batal')::int AS batal"),
        // Dari daftar sampai benar-benar duduk; yang belum duduk tidak ikut (selisihnya null)
        db.raw('round(avg(extract(epoch FROM (waktu_duduk - waktu_daftar)) / 60))::int AS rata_rata_tunggu_menit'),
      ),
    db('orders')
      .whereRaw(`${tanggalWib('waktu_masuk_dapur')} = ?`, [tanggal])
      .whereNot('status', 'dibatalkan')
      .first(
        db.raw('count(*)::int AS pesanan'),
        db.raw('round(avg(extract(epoch FROM (waktu_siap - waktu_masuk_dapur)) / 60))::int AS rata_rata_masak_menit'),
        // Yang masih dimasak ikut dihitung dengan waktu sekarang: justru pesanan paling bermasalah
        db.raw('count(*) FILTER (WHERE extract(epoch FROM (coalesce(waktu_siap, now()) - waktu_masuk_dapur)) / 60 > ?)::int AS terlambat', [
          batasTerlambat,
        ]),
      ),
    db('tables')
      .where({ aktif: true })
      .first(db.raw("count(*) FILTER (WHERE status = 'terisi')::int AS terpakai"), db.raw('count(*)::int AS total')),
    db('payments')
      .where({ status: 'berhasil' })
      .whereRaw(`${tanggalWib('waktu_bayar')} = ?`, [tanggal])
      .first(
        db.raw('coalesce(sum(jumlah), 0)::bigint AS total'),
        db.raw("coalesce(sum(jumlah) FILTER (WHERE metode = 'qris_simulasi'), 0)::bigint AS qris"),
        db.raw("coalesce(sum(jumlah) FILTER (WHERE metode = 'tunai_kasir'), 0)::bigint AS tunai"),
      ),
    db('order_items as i')
      .join('orders as o', 'o.id', 'i.order_id')
      .whereRaw(`${tanggalWib('o.waktu_masuk_dapur')} = ?`, [tanggal])
      .whereNot('o.status', 'dibatalkan')
      .where('i.dibatalkan', false)
      .groupBy('i.nama_menu')
      .orderBy([{ column: 'jumlah', order: 'desc' }, { column: 'i.nama_menu' }])
      .limit(3)
      .select('i.nama_menu as nama', db.raw('sum(i.jumlah)::int AS jumlah')),
    db('surveys')
      .whereRaw(`${tanggalWib('created_at')} = ?`, [tanggal])
      .first(db.raw('count(*)::int AS jumlah'), db.raw('round(avg(rating)::numeric, 1) AS rata_rata_rating')),
    db('dining_sessions')
      .whereRaw(`${tanggalWib('waktu_duduk')} = ?`, [tanggal])
      .groupByRaw(jamWib('waktu_duduk'))
      .select(db.raw(`${jamWib('waktu_duduk')} AS jam`), db.raw('count(*)::int AS grup_datang')),
    // Tumpukan antrean tepat di awal setiap jam (titik waktu WIB). Jam yang belum terjadi = 0
    jam.length
      ? db.raw(
          `SELECT h AS jam,
             (SELECT count(*)::int FROM queue_entries q
               WHERE q.tanggal = ?::date AND t.titik <= now() AND q.waktu_daftar <= t.titik
                 AND coalesce(q.waktu_duduk, q.waktu_selesai, now()) > t.titik) AS antrean
           FROM generate_series(?::int, ?::int) AS h,
                LATERAL (SELECT (?::date + make_interval(hours => h)) AT TIME ZONE 'Asia/Jakarta' AS titik) t`,
          [tanggal, jam[0], jam.at(-1), tanggal],
        )
      : { rows: [] },
  ]);

  const datangPerJam = new Map(datang.map((d) => [d.jam, d.grup_datang]));
  const antreanPerJam = new Map(menunggu.rows.map((m) => [m.jam, m.antrean]));
  return {
    tanggal,
    kunjungan: { grup: kunjungan.grup, orang: kunjungan.orang, rata_rata_per_grup: keAngka(kunjungan.rata_rata_per_grup) },
    antrean: {
      total_daftar: antrean.total_daftar,
      duduk: antrean.duduk,
      dilewati: antrean.dilewati,
      batal: antrean.batal,
      rata_rata_tunggu_menit: antrean.rata_rata_tunggu_menit,
    },
    dapur: {
      pesanan: dapur.pesanan,
      rata_rata_masak_menit: dapur.rata_rata_masak_menit,
      terlambat: dapur.terlambat,
      batas_terlambat_menit: batasTerlambat,
    },
    meja: {
      okupansi_sekarang_persen: meja.total ? Math.round((meja.terpakai / meja.total) * 10_000) / 100 : null,
      terpakai: meja.terpakai,
      total: meja.total,
    },
    pendapatan_simulasi: { total: pendapatan.total, qris: pendapatan.qris, tunai: pendapatan.tunai },
    menu_terlaris: menuTerlaris,
    survei: { jumlah: survei.jumlah, rata_rata_rating: keAngka(survei.rata_rata_rating) },
    per_jam: jam.map((h) => ({ jam: labelJam(h), grup_datang: datangPerJam.get(h) ?? 0, antrean: antreanPerJam.get(h) ?? 0 })),
  };
};

// ------------------------------------------------------------------ GET /dashboard/forecast

const POLA_JAM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Periksa ulang jawaban AI. Hanya jam buka yang dipakai; rentang wajib bawah <= prediksi <= atas */
const periksaPrediksi = (jawaban, jamBuka) => {
  if (!Array.isArray(jawaban?.per_jam) || !Number.isInteger(jawaban.total_prediksi_orang) || jawaban.total_prediksi_orang < 0) {
    throw new Error('prediksi dari layanan AI tidak sesuai kontrak');
  }
  const perJam = new Map();
  for (const p of jawaban.per_jam) {
    const nilai = [p?.batas_bawah, p?.prediksi_grup, p?.batas_atas];
    if (typeof p?.jam !== 'string' || !POLA_JAM.test(p.jam) || !nilai.every((n) => Number.isInteger(n) && n >= 0)) {
      throw new Error('baris prediksi dari layanan AI tidak sesuai kontrak');
    }
    if (nilai[0] > nilai[1] || nilai[1] > nilai[2]) throw new Error('rentang prediksi dari layanan AI terbalik');
    perJam.set(Number(p.jam.slice(0, 2)), { prediksi_grup: nilai[1], rentang: [nilai[0], nilai[2]] });
  }
  const hasil = jamBuka.filter((h) => perJam.has(h)).map((h) => ({ jam: labelJam(h), ...perJam.get(h) }));
  if (hasil.length === 0) throw new Error('prediksi dari layanan AI tidak memuat jam buka');
  return { per_jam: hasil, total_prediksi_orang: jawaban.total_prediksi_orang };
};

/**
 * Cadangan: hari yang sama (mis. Selasa) pada 4 minggu terakhir yang sudah lewat. Rata-rata dari minggu yang ada
 * kunjungannya, rentang = terendah..tertinggi. Kurang dari 2 minggu berdata -> null (data belum cukup).
 */
const prediksiCadangan = async (tanggal, jamBuka) => {
  const hariIni = hariIniWib();
  let terakhir = tanggal;
  while (terakhir >= hariIni) terakhir = geserTanggal(terakhir, -7);
  const pekan = Array.from({ length: MINGGU_CADANGAN }, (_, i) => geserTanggal(terakhir, -7 * i));

  const baris = await db('dining_sessions')
    .whereIn(db.raw(tanggalWib('waktu_duduk')), pekan)
    .groupByRaw(`${tanggalWib('waktu_duduk')}, ${jamWib('waktu_duduk')}`)
    .select(
      db.raw(`to_char(${tanggalWib('waktu_duduk')}, 'YYYY-MM-DD') AS tanggal`),
      db.raw(`${jamWib('waktu_duduk')} AS jam`),
      db.raw('count(*)::int AS grup'),
      db.raw('sum(jumlah_orang)::int AS orang'),
    );
  const tanggalBerdata = [...new Set(baris.map((b) => b.tanggal))];
  if (tanggalBerdata.length < MIN_MINGGU_CADANGAN) return null;

  const grupPada = (t, h) => baris.find((b) => b.tanggal === t && b.jam === h)?.grup ?? 0;
  const per_jam = jamBuka.map((h) => {
    const nilai = tanggalBerdata.map((t) => grupPada(t, h));
    const rata = nilai.reduce((s, n) => s + n, 0) / nilai.length;
    return { jam: labelJam(h), prediksi_grup: Math.round(rata), rentang: [Math.min(...nilai), Math.max(...nilai)] };
  });
  const orangPerHari = tanggalBerdata.map((t) => baris.filter((b) => b.tanggal === t).reduce((s, b) => s + b.orang, 0));
  return { per_jam, total_prediksi_orang: Math.round(orangPerHari.reduce((s, n) => s + n, 0) / orangPerHari.length) };
};

/** Riwayat per jam 8 minggu terakhir (sampai kemarin) untuk model: kunjungan yang duduk */
const bacaRiwayatPerJam = async () => {
  const hariIni = hariIniWib();
  return db('dining_sessions')
    .whereRaw(`${tanggalWib('waktu_duduk')} >= ?::date AND ${tanggalWib('waktu_duduk')} < ?::date`, [
      geserTanggal(hariIni, -HARI_RIWAYAT_PREDIKSI),
      hariIni,
    ])
    .groupByRaw(`${tanggalWib('waktu_duduk')}, ${jamWib('waktu_duduk')}`)
    .orderByRaw(`${tanggalWib('waktu_duduk')}, ${jamWib('waktu_duduk')}`)
    .select(
      db.raw(`to_char(${tanggalWib('waktu_duduk')}, 'YYYY-MM-DD') AS tanggal`),
      db.raw(`lpad(${jamWib('waktu_duduk')}::text, 2, '0') || ':00' AS jam`),
      db.raw('count(*)::int AS grup_datang'),
      db.raw('sum(jumlah_orang)::int AS orang_datang'),
    );
};

export const prediksiKepadatan = async (tanggal) => {
  const jamBuka = daftarJamBuka(await bacaPengaturan());
  try {
    const hasil = periksaPrediksi(
      await panggilAi('/ai/crowd-forecast', { tanggal, riwayat: await bacaRiwayatPerJam() }, BATAS_WAKTU_PREDIKSI_MS),
      jamBuka,
    );
    return { tersedia: true, sumber: 'ai', tanggal, ...hasil };
  } catch (err) {
    if (!env.isTest) console.warn(`[dashboard] prediksi pakai cadangan: ${err.message}`);
  }
  const cadangan = await prediksiCadangan(tanggal, jamBuka);
  if (!cadangan) return { tersedia: false, tanggal, pesan: 'Data belum cukup untuk prediksi' };
  return { tersedia: true, sumber: 'cadangan', tanggal, ...cadangan };
};

// ------------------------------------------------------------------ POST /dashboard/simulate

/** Kondisi restoran sekarang: meja aktif + kebiasaan 4 minggu terakhir (bawaan bila belum ada data) */
const bacaKondisiSekarang = async () => {
  const [meja, kebiasaan] = await Promise.all([
    db('tables')
      .where({ aktif: true })
      .first(db.raw('count(*)::int AS jumlah_meja'), db.raw('coalesce(sum(kapasitas), 0)::int AS kapasitas_total')),
    db('dining_sessions')
      .where({ status: 'selesai' })
      .whereRaw(`waktu_duduk >= now() - make_interval(days => ?)`, [HARI_KONDISI_SIMULASI])
      .first(db.raw('avg(extract(epoch FROM (waktu_selesai - waktu_duduk)) / 60) AS lama'), db.raw('avg(jumlah_orang) AS orang')),
  ]);
  const lama = keAngka(kebiasaan.lama);
  const orang = keAngka(kebiasaan.orang);
  return {
    jumlah_meja: meja.jumlah_meja,
    kapasitas_total: meja.kapasitas_total,
    // Batas model: 0 < lama <= 300 menit
    rata_rata_lama_duduk_menit: lama ? Math.min(300, Math.max(5, satuDesimal(lama))) : LAMA_DUDUK_BAWAAN,
    rata_rata_orang_per_grup: orang ? satuDesimal(orang) : ORANG_PER_GRUP_BAWAAN,
  };
};

const periksaSimulasi = (jawaban) => {
  const hasil = (h) => {
    if (!Number.isInteger(h?.rata_rata_tunggu_menit) || !Number.isInteger(h?.antrean_terpanjang) || h.rata_rata_tunggu_menit < 0 || h.antrean_terpanjang < 0) {
      throw new Error('hasil simulasi dari layanan AI tidak sesuai kontrak');
    }
    return { rata_rata_tunggu_menit: h.rata_rata_tunggu_menit, antrean_terpanjang: h.antrean_terpanjang };
  };
  const kesimpulan = typeof jawaban?.kesimpulan === 'string' ? jawaban.kesimpulan.trim().slice(0, 300) : '';
  if (!kesimpulan) throw new Error('kesimpulan simulasi kosong');
  return { sebelum: hasil(jawaban.sebelum), sesudah: hasil(jawaban.sesudah), kesimpulan };
};

export const simulasi = async ({ tanggal, tambah_meja: tambahMeja = 0, kenaikan_pengunjung_persen: kenaikan = 0 }) => {
  const kondisi = await bacaKondisiSekarang();
  const skenario = { tambah_meja: tambahMeja, kenaikan_pengunjung_persen: kenaikan };
  if (kondisi.jumlah_meja === 0) {
    // Bentuk sama dengan jawaban "AI tidak tersedia" di bawah (ada skenario), supaya frontend cukup satu cara baca
    return { tersedia: false, tanggal, skenario, pesan: 'Belum ada meja aktif untuk disimulasikan' };
  }
  if (kondisi.jumlah_meja + tambahMeja < 1) {
    throw HttpError.badRequest('Input tidak valid', [
      { field: 'tambah_meja', message: `Jumlah meja setelah skenario minimal 1 (sekarang ${kondisi.jumlah_meja} meja)` },
    ]);
  }
  try {
    const hasil = periksaSimulasi(
      await panggilAi('/ai/simulate', { tanggal, skenario, kondisi_sekarang: kondisi }, BATAS_WAKTU_SIMULASI_MS),
    );
    return { tersedia: true, sumber: 'ai', tanggal, skenario, kondisi_sekarang: kondisi, ...hasil };
  } catch (err) {
    if (!env.isTest) console.warn(`[dashboard] simulasi tidak tersedia: ${err.message}`);
    return { tersedia: false, tanggal, skenario, pesan: 'Layanan simulasi sedang tidak tersedia' };
  }
};
