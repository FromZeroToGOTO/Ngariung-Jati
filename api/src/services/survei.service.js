/**
 * Survei kepuasan (kontrak API kelompok I, docs/skema-database.md bagian 12).
 *
 *   POST /public/sessions/:token/survey   kirimSurvei: setelah lunas, paling lambat 24 jam, satu kali per kunjungan
 *   GET  /surveys                         daftarSurvei: daftar + ringkasan (manager)
 *
 * Analisis AI (POST /ai/survey/analyze, batas 10 detik) berjalan di belakang layar SETELAH survei tersimpan, jadi
 * pelanggan langsung mendapat "Terima kasih" walau layanan AI mati.
 *   - Tanpa komentar: tidak dianalisis (`tanpa_komentar`). Bintang hanya rating, bukan penentu sentimen.
 *   - Gagal / jawaban tidak sesuai kontrak: `gagal`, dicoba ulang pengecek berkala tiap 10 menit,
 *     paling banyak 3 percobaan (`percobaan_analisis`).
 * Survei anonim: tidak ada nama atau nomor HP, dan yang dikirim ke AI hanya isi survei.
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_MANAGER } from '../realtime/socket.js';
import { bacaNomorMejaKunjungan } from './kunjungan.service.js';
import { BATAS_SURVEI_MS, tokenSah } from './pesanan.service.js';

export const SENTIMEN = ['positif', 'negatif', 'campuran'];
export const KATEGORI = [
  'rasa_makanan',
  'waktu_tunggu',
  'pelayanan',
  'harga',
  'suasana_tempat',
  'fasilitas_kebersihan',
  'lokasi_akses',
  'lainnya',
];
/** Nilai filter `sentimen` di GET /surveys: hasil AI + dua keadaan tanpa sentimen */
export const FILTER_SENTIMEN = [...SENTIMEN, 'belum_dianalisis', 'tanpa_komentar'];

export const MAKS_PERCOBAAN = 3;
const BATAS_WAKTU_AI_MS = 10_000;
const BATAS_WAKTU_RINGKASAN_MS = 15_000;
const PANJANG_MODEL = 50;
const MAKS_PER_PUTARAN = 20;
const MAKS_SURVEI_RINGKASAN = 500;
const MAKS_POIN_RINGKASAN = 10;

/** Analisis yang sedang berjalan di belakang layar (tes menunggunya lewat tungguAnalisis) */
const berjalan = new Set();

/** POST ke layanan AI dengan X-API-Key dan batas waktu; juga dipakai analisis ulasan menu */
export const panggilAi = async (jalur, body, batasMs) => {
  const res = await fetch(`${env.aiServiceUrl}${jalur}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': env.aiServiceApiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(batasMs),
  });
  if (!res.ok) throw new Error(`layanan AI menjawab ${res.status}`);
  return res.json();
};

const tanyaAi = (s) =>
  panggilAi(
    '/ai/survey/analyze',
    {
      survey_id: s.id,
      rating: s.rating,
      rating_rasa: s.rating_rasa,
      rating_waktu_tunggu: s.rating_waktu_tunggu,
      rating_pelayanan: s.rating_pelayanan,
      komentar: s.komentar,
    },
    BATAS_WAKTU_AI_MS,
  );

/**
 * Periksa ulang jawaban AI sesuai kontrak (kontrak layanan AI no. 4): sentimen dari daftar, kategori minimal 1
 * dan SEMUANYA dari 8 kategori, model_versi wajib. Di luar itu dianggap gagal -> dicoba ulang (maks 3 kali),
 * supaya hasil yang salah tidak diam-diam tersimpan sebagai "selesai" dan mengacaukan grafik kategori.
 */
const periksaJawaban = (jawaban) => {
  if (!SENTIMEN.includes(jawaban?.sentimen)) throw new Error('sentimen dari layanan AI tidak sesuai kontrak');
  const { kategori } = jawaban;
  if (!Array.isArray(kategori) || kategori.length === 0 || !kategori.every((k) => KATEGORI.includes(k))) {
    throw new Error('kategori dari layanan AI tidak sesuai kontrak');
  }
  const model = typeof jawaban.model_versi === 'string' ? jawaban.model_versi.trim().slice(0, PANJANG_MODEL) : '';
  if (!model) throw new Error('model_versi dari layanan AI kosong');
  return { sentimen: jawaban.sentimen, kategori: [...new Set(kategori)], model };
};

/**
 * Analisis satu survei. Percobaan dihitung SEBELUM memanggil AI, jadi server yang mati di tengah jalan pun tetap
 * terhitung. Mengembalikan status akhirnya, atau null kalau survei ini tidak perlu (lagi) dianalisis.
 */
export const analisisSurvei = async (id) => {
  const [survei] = await db('surveys')
    .where({ id })
    .whereIn('status_analisis', ['menunggu', 'gagal'])
    .where('percobaan_analisis', '<', MAKS_PERCOBAAN)
    .update({ percobaan_analisis: db.raw('percobaan_analisis + 1') })
    .returning(['id', 'rating', 'rating_rasa', 'rating_waktu_tunggu', 'rating_pelayanan', 'komentar']);
  if (!survei) return null;

  if (!survei.komentar?.trim()) {
    await db('surveys').where({ id }).update({ status_analisis: 'tanpa_komentar' });
    return 'tanpa_komentar';
  }

  try {
    const hasil = periksaJawaban(await tanyaAi(survei));
    await db('surveys').where({ id }).update({
      sentimen: hasil.sentimen,
      kategori: hasil.kategori,
      model_analisis: hasil.model,
      waktu_dianalisis: db.fn.now(),
      status_analisis: 'selesai',
    });
    return 'selesai';
  } catch (err) {
    await db('surveys').where({ id }).update({ status_analisis: 'gagal' });
    if (!env.isTest) console.warn(`[survei] analisis survei ${id} gagal: ${err.message}`);
    return 'gagal';
  }
};

/** Mulai analisis tanpa ditunggu: pelanggan tidak ikut menunggu AI */
const jalankanAnalisis = (id) => {
  const janji = analisisSurvei(id)
    .catch((err) => {
      if (!env.isTest) console.error(`[survei] analisis survei ${id} error`, err);
    })
    .finally(() => berjalan.delete(janji));
  berjalan.add(janji);
};

/** Khusus tes: tunggu semua analisis di belakang layar selesai */
export const tungguAnalisis = () => Promise.allSettled([...berjalan]);

/**
 * Pengecek berkala (tiap 10 menit): survei `gagal`, atau `menunggu` lebih dari 2 menit (server sempat mati
 * sebelum memanggil AI), yang percobaannya belum 3. Dikirim satu per satu supaya layanan AI tidak dibanjiri.
 * `hanyaId` khusus tes: survei lain di database pengembang tidak ikut dianalisis layanan AI tiruan.
 */
export const analisisSurveiTertunda = async ({ hanyaId } = {}) => {
  const daftar = await db('surveys')
    .modify((q) => {
      if (hanyaId) q.whereIn('id', hanyaId);
    })
    .where('percobaan_analisis', '<', MAKS_PERCOBAAN)
    .where((q) =>
      q
        .where('status_analisis', 'gagal')
        .orWhere((q2) => q2.where('status_analisis', 'menunggu').whereRaw("created_at < now() - interval '2 minutes'")),
    )
    .orderBy([{ column: 'created_at' }, { column: 'id' }])
    .limit(MAKS_PER_PUTARAN)
    .pluck('id');
  const hasil = [];
  for (const id of daftar) hasil.push(await analisisSurvei(id));
  return hasil;
};

/**
 * POST /public/sessions/:token/survey. data sudah divalidasi route (rating wajib 1-5, aspek opsional, komentar).
 * Mengembalikan { id, rating, pesan }.
 */
export const kirimSurvei = async (token, data) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');
  const komentar = data.komentar?.trim() || null;

  const { kunjungan, survei } = await db.transaction(async (trx) => {
    // Kunci kunjungan: kiriman bersamaan dari beberapa HP di meja yang sama diproses satu per satu
    const kunjungan = await trx('dining_sessions').where({ token }).forUpdate().first('id');
    if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');

    const tagihan = await trx('bills').where({ dining_session_id: kunjungan.id }).first('status', 'waktu_lunas');
    if (tagihan?.status !== 'lunas') throw HttpError.conflict('Survei bisa diisi setelah pembayaran selesai');
    if (await trx('surveys').where({ dining_session_id: kunjungan.id }).first('id')) {
      throw HttpError.conflict('Survei untuk kunjungan ini sudah diisi');
    }
    if (Date.now() - new Date(tagihan.waktu_lunas).getTime() > BATAS_SURVEI_MS) {
      throw HttpError.conflict('Batas waktu pengisian survei sudah lewat');
    }

    const [baru] = await trx('surveys')
      .insert({
        dining_session_id: kunjungan.id,
        rating: data.rating,
        rating_rasa: data.rating_rasa ?? null,
        rating_waktu_tunggu: data.rating_waktu_tunggu ?? null,
        rating_pelayanan: data.rating_pelayanan ?? null,
        komentar,
        status_analisis: komentar ? 'menunggu' : 'tanpa_komentar',
      })
      .returning('*');
    return { kunjungan, survei: baru };
  });

  const meja = (await bacaNomorMejaKunjungan([kunjungan.id])).get(kunjungan.id) ?? [];
  emitTo(ROOM_MANAGER, 'survei:baru', {
    rating: survei.rating,
    rating_rasa: survei.rating_rasa,
    rating_waktu_tunggu: survei.rating_waktu_tunggu,
    rating_pelayanan: survei.rating_pelayanan,
    meja,
  });
  if (komentar) jalankanAnalisis(survei.id);

  return { id: survei.id, rating: survei.rating, pesan: 'Terima kasih atas penilaian Anda!' };
};

const tanggalWib = (kolom) => `(${kolom} AT TIME ZONE 'Asia/Jakarta')::date`;
const bulatkan = (nilai) => (nilai === null || nilai === undefined ? null : Math.round(Number(nilai) * 10) / 10);

/** Ringkasan seluruh survei dalam periode (filter rating/sentimen/kategori hanya untuk daftar) */
const ringkasanSurvei = async (periode) => {
  const [angka, distribusi, kategori] = await Promise.all([
    periode
      .clone()
      .first(
        db.raw('count(*)::int AS jumlah'),
        db.raw('avg(rating) AS rating'),
        db.raw('avg(rating_rasa) AS rasa'),
        db.raw('avg(rating_waktu_tunggu) AS waktu_tunggu'),
        db.raw('avg(rating_pelayanan) AS pelayanan'),
        db.raw("count(*) FILTER (WHERE sentimen = 'positif')::int AS positif"),
        db.raw("count(*) FILTER (WHERE sentimen = 'campuran')::int AS campuran"),
        db.raw("count(*) FILTER (WHERE sentimen = 'negatif')::int AS negatif"),
        db.raw("count(*) FILTER (WHERE status_analisis IN ('menunggu', 'gagal'))::int AS belum_dianalisis"),
        db.raw("count(*) FILTER (WHERE status_analisis = 'tanpa_komentar')::int AS tanpa_komentar"),
      ),
    periode.clone().groupBy('rating').select('rating', db.raw('count(*)::int AS jumlah')),
    db
      .from(periode.clone().select(db.raw('unnest(kategori) AS kategori')).as('k'))
      .groupBy('kategori')
      .orderBy([{ column: 'jumlah', order: 'desc' }, { column: 'kategori' }])
      .select('kategori', db.raw('count(*)::int AS jumlah')),
  ]);

  const distribusiRating = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const d of distribusi) distribusiRating[d.rating] = d.jumlah;
  return {
    jumlah: angka.jumlah,
    rata_rata_rating: bulatkan(angka.rating),
    rata_rata_aspek: { rasa: bulatkan(angka.rasa), waktu_tunggu: bulatkan(angka.waktu_tunggu), pelayanan: bulatkan(angka.pelayanan) },
    distribusi_rating: distribusiRating,
    sentimen: {
      positif: angka.positif,
      campuran: angka.campuran,
      negatif: angka.negatif,
      belum_dianalisis: angka.belum_dianalisis,
      tanpa_komentar: angka.tanpa_komentar,
    },
    kategori_teratas: kategori,
  };
};

/**
 * GET /surveys (manager): survei dalam periode (tanggal WIB), terbaru dulu, dibagi per halaman, + ringkasan.
 * Item tanpa nama dan nomor HP (survei memang tidak menyimpannya).
 */
export const daftarSurvei = async ({ dari, sampai, rating, sentimen, kategori, page, limit }) => {
  const periode = db('surveys').whereRaw(`${tanggalWib('created_at')} BETWEEN ? AND ?`, [dari, sampai]);
  const terpilih = periode.clone().modify((q) => {
    if (rating) q.where('rating', rating);
    if (sentimen === 'belum_dianalisis') q.whereIn('status_analisis', ['menunggu', 'gagal']);
    else if (sentimen === 'tanpa_komentar') q.where('status_analisis', 'tanpa_komentar');
    else if (sentimen) q.where('sentimen', sentimen);
    if (kategori) q.whereRaw('? = ANY(kategori)', [kategori]);
  });

  const [[{ total }], baris, ringkasan] = await Promise.all([
    terpilih.clone().count('* as total'),
    terpilih
      .clone()
      .orderBy([{ column: 'created_at', order: 'desc' }, { column: 'id', order: 'desc' }])
      .limit(limit)
      .offset((page - 1) * limit)
      .select('*'),
    ringkasanSurvei(periode),
  ]);
  const meja = await bacaNomorMejaKunjungan([...new Set(baris.map((s) => s.dining_session_id))]);

  return {
    periode: { dari, sampai },
    items: baris.map((s) => ({
      id: s.id,
      rating: s.rating,
      rating_rasa: s.rating_rasa,
      rating_waktu_tunggu: s.rating_waktu_tunggu,
      rating_pelayanan: s.rating_pelayanan,
      komentar: s.komentar,
      sentimen: s.sentimen,
      kategori: s.kategori,
      status_analisis: s.status_analisis,
      meja: meja.get(s.dining_session_id) ?? [],
      waktu: s.created_at,
    })),
    meta: { page, limit, total },
    ringkasan,
  };
};

const daftarTeks = (nilai) =>
  Array.isArray(nilai)
    ? nilai
        .filter((t) => typeof t === 'string' && t.trim())
        .map((t) => t.trim().slice(0, 500))
        .slice(0, MAKS_POIN_RINGKASAN)
    : [];

/**
 * GET /surveys/summary (manager): ringkasan periode dari layanan AI (/ai/survey/summary, 15 detik), tidak disimpan.
 * Dikirim maks 500 survei terbaru (isi survei saja, tanpa meja atau token). AI gagal / tidak ada survei ->
 * `sumber: "cadangan"`: statistik + 5 komentar dengan bintang terendah.
 */
export const ringkasanSurveiAi = async ({ dari, sampai }) => {
  const periode = db('surveys').whereRaw(`${tanggalWib('created_at')} BETWEEN ? AND ?`, [dari, sampai]);
  const angka = await periode.clone().first(db.raw('count(*)::int AS jumlah'), db.raw('avg(rating) AS rating'));
  const dasar = { periode: { dari, sampai }, statistik: { jumlah: angka.jumlah, rata_rata_rating: bulatkan(angka.rating) } };

  if (angka.jumlah > 0) {
    try {
      const survei = await periode
        .clone()
        .orderBy([{ column: 'created_at', order: 'desc' }, { column: 'id', order: 'desc' }])
        .limit(MAKS_SURVEI_RINGKASAN)
        .select('rating', 'rating_rasa', 'rating_waktu_tunggu', 'rating_pelayanan', 'komentar', 'sentimen', 'kategori', 'created_at');
      const jawaban = await panggilAi(
        '/ai/survey/summary',
        {
          dari,
          sampai,
          survei: survei.map(({ created_at: waktu, ...s }) => ({ ...s, waktu })),
        },
        BATAS_WAKTU_RINGKASAN_MS,
      );
      const ringkasan = typeof jawaban?.ringkasan === 'string' ? jawaban.ringkasan.trim().slice(0, 2000) : '';
      if (!ringkasan) throw new Error('ringkasan dari layanan AI kosong');
      return {
        sumber: 'ai',
        ...dasar,
        ringkasan,
        poin_positif: daftarTeks(jawaban.poin_positif),
        poin_perbaikan: daftarTeks(jawaban.poin_perbaikan),
      };
    } catch (err) {
      if (!env.isTest) console.warn(`[survei] ringkasan pakai cadangan: ${err.message}`);
    }
  }

  const terendah = await periode
    .clone()
    .whereRaw("btrim(coalesce(komentar, '')) <> ''")
    .orderBy([{ column: 'rating' }, { column: 'created_at', order: 'desc' }, { column: 'id', order: 'desc' }])
    .limit(5)
    .select('rating', 'komentar', 'created_at');
  return {
    sumber: 'cadangan',
    ...dasar,
    ringkasan: null,
    poin_positif: [],
    poin_perbaikan: [],
    komentar_terendah: terendah.map((s) => ({ rating: s.rating, komentar: s.komentar, waktu: s.created_at })),
  };
};
