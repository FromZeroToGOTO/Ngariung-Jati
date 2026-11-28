/**
 * Asisten AI untuk pelanggan (POST /public/assistant/chat, kontrak API kelompok J dan "Kontrak layanan AI" no. 3).
 *
 * Alur:
 *   1. Konteks penanya dari token (opsional): `queue_token` -> nomor, status, posisi, estimasi antrean;
 *      `session_token` -> nomor meja dan pesanan kunjungan yang masih aktif. Tanpa nama, nomor HP, atau token.
 *      Token yang salah atau sudah tidak berlaku diabaikan (chat tetap dijawab, tanpa konteks).
 *   2. Pertanyaan dikirim ke layanan AI (POST /ai/assistant/chat, batas 10 detik).
 *   3. Jawaban AI diperiksa ulang: `jawaban` wajib teks, `tindakan` hanya link yang diizinkan
 *      (/menu, /antrean/daftar, /booking, atau WhatsApp outlet), paling banyak 2.
 *   4. "Fitur AI tidak pernah membuat endpoint gagal": AI mati, lambat, atau jawabannya tidak sah ->
 *      JAWABAN TEMPLAT berdasarkan kata kunci dan data langsung, `sumber: "cadangan"`.
 *
 * Asisten hanya menjawab, tidak bertindak, dan obrolan TIDAK disimpan (tidak ada tulis ke database).
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { INFO_RESTORAN } from '../config/restoran.js';
import { HttpError } from '../utils/http-error.js';
import { bacaPengaturanAntrean, lihatAntreanPublik } from './antrean.service.js';
import { bacaStatusLangsung } from './status-langsung.service.js';

/** Batas TOTAL satu chat sampai jawaban AI (kontrak: cadangan paling lambat 10 detik) */
const BATAS_WAKTU_AI_MS = 10_000;
/** Kalau sisa waktu lebih kecil dari ini, AI tidak dipanggil (hampir pasti tidak sempat menjawab) */
const MIN_SISA_AI_MS = 1_000;
/** Setelah AI gagal, langsung pakai templat selama jeda ini (pelanggan tidak menunggu 10 detik berulang-ulang) */
const JEDA_SETELAH_GAGAL_MS = 30_000;
const MAKS_TINDAKAN = 2;
const MAKS_PANJANG_JAWABAN = 4000;
const MAKS_PANJANG_LABEL = 50;
/** Batas isi konteks kunjungan, sama dengan skema layanan AI */
const MAKS_PESANAN = 30;
const MAKS_MENU_PER_PESANAN = 50;
const LINK_HALAMAN = ['/menu', '/antrean/daftar', '/booking'];
const POLA_TOKEN = /^[A-Za-z0-9_-]{16,100}$/;

let waktuGagalTerakhir = 0;

// ------------------------------------------------------------------ konteks penanya

const konteksAntrean = async (token) => {
  try {
    const a = await lihatAntreanPublik(token);
    return {
      nomor: a.nomor,
      status: a.status,
      posisi: a.posisi,
      estimasi_min: a.estimasi_min,
      estimasi_max: a.estimasi_max,
    };
  } catch (err) {
    if (err instanceof HttpError && err.statusCode === 404) return null;
    throw err;
  }
};

const konteksKunjungan = async (token) => {
  if (!POLA_TOKEN.test(token)) return null;
  const kunjungan = await db('dining_sessions').where({ token, status: 'aktif' }).first('id', 'table_id');
  if (!kunjungan) return null;

  // Meja utama dulu, lalu meja tambahan (gabung meja)
  const meja = await db('tables')
    .where('id', kunjungan.table_id)
    .orWhere('gabung_dengan', kunjungan.table_id)
    .orderByRaw('gabung_dengan IS NOT NULL, nomor')
    .pluck('nomor');

  const pesanan = await db('orders')
    .where({ dining_session_id: kunjungan.id })
    .whereNot('status', 'dibatalkan')
    .orderBy('id', 'desc')
    .limit(MAKS_PESANAN)
    .select('id', 'status');
  const item = pesanan.length
    ? await db('order_items')
        .whereIn(
          'order_id',
          pesanan.map((p) => p.id),
        )
        .where({ dibatalkan: false })
        .orderBy('id')
        .select('order_id', 'nama_menu')
    : [];

  return {
    meja,
    pesanan: pesanan.reverse().map((p) => ({
      status: p.status,
      menu: item
        .filter((i) => i.order_id === p.id)
        .map((i) => i.nama_menu)
        .slice(0, MAKS_MENU_PER_PESANAN),
    })),
  };
};

/** { antrean?, kunjungan? } atau null kalau tidak ada konteks yang berlaku */
const bacaKonteks = async ({ queue_token: tokenAntrean, session_token: tokenKunjungan } = {}) => {
  const [antrean, kunjungan] = await Promise.all([
    tokenAntrean ? konteksAntrean(tokenAntrean) : null,
    tokenKunjungan ? konteksKunjungan(tokenKunjungan) : null,
  ]);
  const konteks = { ...(antrean && { antrean }), ...(kunjungan && { kunjungan }) };
  return Object.keys(konteks).length > 0 ? konteks : null;
};

// ------------------------------------------------------------------ layanan AI

const linkWaOutlet = (nomorWa) => `https://wa.me/${nomorWa}`;

/** Hanya halaman yang diizinkan kontrak atau WhatsApp OUTLET INI (bukan nomor WhatsApp lain) */
const linkDiizinkan = (link, nomorWa) => {
  if (LINK_HALAMAN.includes(link)) return true;
  // Nomor WA belum diisi di pengaturan -> tidak ada link WA yang sah (bukan "https://wa.me/undefined")
  if (!nomorWa) return false;
  const wa = linkWaOutlet(nomorWa);
  return link === wa || link.startsWith(`${wa}?`);
};

/** Periksa ulang jawaban AI. Mengembalikan { jawaban, tindakan } atau null kalau tidak sah */
export const rapikanJawabanAi = (jawaban, nomorWa) => {
  const teks = typeof jawaban?.jawaban === 'string' ? jawaban.jawaban.trim() : '';
  if (teks === '' || teks.length > MAKS_PANJANG_JAWABAN) return null;

  const tindakan = (Array.isArray(jawaban.tindakan) ? jawaban.tindakan : [])
    .filter(
      (t) =>
        typeof t?.label === 'string' &&
        typeof t?.link === 'string' &&
        t.label.trim() !== '' &&
        t.label.trim().length <= MAKS_PANJANG_LABEL &&
        linkDiizinkan(t.link, nomorWa),
    )
    .slice(0, MAKS_TINDAKAN)
    .map((t) => ({ label: t.label.trim(), link: t.link }));

  return { jawaban: teks, tindakan };
};

class JawabanAiDitolak extends Error {}

/** batasMs = sisa waktu dari batas total chat (lihat tanyaAsisten) */
const tanyaAi = async (masukan, nomorWa, batasMs) => {
  const res = await fetch(`${env.aiServiceUrl}/ai/assistant/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': env.aiServiceApiKey },
    body: JSON.stringify(masukan),
    signal: AbortSignal.timeout(batasMs),
  });
  // 422: layanan AI menolak isi permintaan INI (bukan tanda layanannya rusak)
  if (res.status === 422) throw new JawabanAiDitolak('layanan AI menolak permintaan (422)');
  if (!res.ok) throw new Error(`layanan AI menjawab ${res.status}`);
  const hasil = rapikanJawabanAi(await res.json(), nomorWa);
  if (!hasil) throw new Error('jawaban layanan AI tidak sesuai kontrak');
  return hasil;
};

// ------------------------------------------------------------------ jawaban cadangan (templat)

/** Urutan penting: pertanyaan "booking meja" masuk booking, bukan meja */
const TOPIK = [
  { nama: 'booking', pola: /\b(booking|book|reservasi|pesan tempat)\b/ },
  { nama: 'antrean', pola: /\b(antre|antri|antrean|antrian|nunggu|menunggu|tunggu|meja|kosong|penuh|rame|ramai)\b/ },
  { nama: 'jam', pola: /\b(jam|buka|tutup|operasional)\b/ },
  { nama: 'lokasi', pola: /\b(lokasi|alamat|dimana|di mana|maps|peta|arah|rute)\b/ },
  { nama: 'fasilitas', pola: /\b(fasilitas|parkir|parkiran|mushola|musala|musholla|toilet|wc|kursi bayi|baby)\b/ },
  { nama: 'menu', pola: /\b(menu|andalan|favorit|rekomendasi|rekomen|enak|makanan|minuman|harga)\b/ },
];

const cariTopik = (pesan) => {
  const teks = pesan.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  return TOPIK.find((t) => t.pola.test(teks))?.nama ?? null;
};

/** ["A"] -> "A", ["A", "B"] -> "A dan B", ["A", "B", "C"] -> "A, B, dan C" */
const gabungDaftar = (daftar) => {
  if (daftar.length <= 2) return daftar.join(' dan ');
  return `${daftar.slice(0, -1).join(', ')}, dan ${daftar.at(-1)}`;
};

const tindakanWa = (nomorWa) => ({ label: 'Hubungi lewat WhatsApp', link: linkWaOutlet(nomorWa) });

const jawabAntrean = (status, konteks) => {
  const antrean = konteks?.antrean;
  if (antrean?.status === 'menunggu' && antrean.posisi) {
    const estimasi =
      antrean.estimasi_min !== null ? `, perkiraan menunggu ${antrean.estimasi_min}–${antrean.estimasi_max} menit` : '';
    return { jawaban: `Antrean ${antrean.nomor} saat ini di posisi ${antrean.posisi}${estimasi}.`, tindakan: [] };
  }
  if (antrean?.status === 'dipanggil') {
    return { jawaban: `Antrean ${antrean.nomor} sudah dipanggil. Silakan menuju penerima tamu.`, tindakan: [] };
  }

  const { restoran, meja, antrean: semua } = status;
  if (!restoran.buka) {
    return {
      jawaban: `Saat ini restoran sedang tutup. Kami buka pukul ${restoran.jam_buka}–${restoran.jam_tutup} WIB.`,
      tindakan: [],
    };
  }
  let jawaban = `Saat ini ada ${meja.kosong} meja kosong dari ${meja.total} meja`;
  if (semua.grup_menunggu > 0) {
    jawaban += ` dan ${semua.grup_menunggu} rombongan sedang menunggu`;
    if (semua.estimasi_menit) {
      jawaban += `. Perkiraan tunggu untuk rombongan baru sekitar ${semua.estimasi_menit.min}–${semua.estimasi_menit.max} menit`;
    }
  }
  return { jawaban: `${jawaban}.`, tindakan: [{ label: 'Daftar antrean', link: '/antrean/daftar' }] };
};

const jawabMenu = async () => {
  const andalan = await db('menu_items')
    .where({ andalan: true, aktif: true, tersedia: true })
    .orderBy('nama')
    .limit(5)
    .pluck('nama');
  const lengkap = 'Daftar lengkap beserta harganya ada di halaman Menu.';
  return {
    jawaban: andalan.length > 0 ? `Menu andalan kami antara lain ${gabungDaftar(andalan)}. ${lengkap}` : lengkap,
    tindakan: [{ label: 'Lihat menu', link: '/menu' }],
  };
};

/** Jawaban templat. Tidak pernah melempar error */
const jawabCadangan = async (pesan, konteks) => {
  let nomorWa = null;
  try {
    const pengaturan = await bacaPengaturanAntrean();
    nomorWa = pengaturan['restoran.wa_outlet'];

    switch (cariTopik(pesan)) {
      case 'booking':
        return {
          jawaban: 'Untuk booking tempat, silakan buka halaman Booking untuk melihat tanggal dan jam yang masih tersedia.',
          tindakan: [{ label: 'Booking tempat', link: '/booking' }],
        };
      case 'antrean':
        return jawabAntrean(await bacaStatusLangsung(), konteks);
      case 'jam': {
        const { restoran } = await bacaStatusLangsung();
        return {
          jawaban: `Jam buka restoran pukul ${restoran.jam_buka}–${restoran.jam_tutup} WIB. Saat ini restoran sedang ${restoran.buka ? 'buka' : 'tutup'}.`,
          tindakan: [],
        };
      }
      case 'lokasi':
        return {
          jawaban: `Alamat ${INFO_RESTORAN.nama}: ${INFO_RESTORAN.alamat}. Untuk petunjuk arah, hubungi kami lewat WhatsApp.`,
          tindakan: nomorWa ? [tindakanWa(nomorWa)] : [],
        };
      case 'fasilitas':
        return { jawaban: `Fasilitas yang tersedia: ${gabungDaftar(INFO_RESTORAN.fasilitas)}.`, tindakan: [] };
      case 'menu':
        return await jawabMenu();
      default:
        break;
    }
  } catch (err) {
    if (!env.isTest) console.warn(`[asisten] templat gagal: ${err.message}`);
  }
  return {
    jawaban: 'Maaf, asisten sedang tidak tersedia. Silakan hubungi kami lewat WhatsApp.',
    tindakan: nomorWa ? [tindakanWa(nomorWa)] : [],
  };
};

// ------------------------------------------------------------------ utama

/**
 * data: { pesan, riwayat, konteks: { queue_token?, session_token? } } (sudah divalidasi route).
 * Mengembalikan { jawaban, sumber: 'ai' | 'cadangan', tindakan }. Tidak melempar error karena AI.
 */
export const tanyaAsisten = async ({ pesan, riwayat = [], konteks: token = {} }) => {
  // Batas 10 detik dihitung dari AWAL chat. Membaca konteks antrean bisa memakai sampai 3 detik (estimasi AI),
  // jadi AI chat hanya mendapat sisanya. Tanpa ini pelanggan bisa menunggu 3 + 10 = 13 detik.
  const mulai = Date.now();
  const [konteks, pengaturan] = await Promise.all([bacaKonteks(token), bacaPengaturanAntrean()]);
  const sisaMs = BATAS_WAKTU_AI_MS - (Date.now() - mulai);

  if (Date.now() - waktuGagalTerakhir >= JEDA_SETELAH_GAGAL_MS && sisaMs >= MIN_SISA_AI_MS) {
    try {
      const hasil = await tanyaAi(
        { pesan, riwayat, ...(konteks && { konteks }), waktu: new Date().toISOString() },
        pengaturan['restoran.wa_outlet'],
        sisaMs,
      );
      return { jawaban: hasil.jawaban, sumber: 'ai', tindakan: hasil.tindakan };
    } catch (err) {
      if (!(err instanceof JawabanAiDitolak)) waktuGagalTerakhir = Date.now();
      if (!env.isTest) console.warn(`[asisten] pakai jawaban templat: ${err.message}`);
    }
  }

  const cadangan = await jawabCadangan(pesan, konteks);
  return { jawaban: cadangan.jawaban, sumber: 'cadangan', tindakan: cadangan.tindakan };
};

/** Khusus tes: hapus catatan gagal */
export const resetAsisten = () => {
  waktuGagalTerakhir = 0;
};
