/**
 * Ulasan dan rating per menu (docs/kontrak-api.md, 30 Nov 2026):
 *   POST /public/sessions/:token/menu-reviews   tamu mengulas menu yang dipesan (setelah lunas, maks 24 jam)
 *   GET  /public/menu/:id/reviews               teks ulasan satu menu untuk pelanggan, terbaru di atas
 *
 * Aturan (sama dengan survei): hanya setelah tagihan lunas, paling lambat 24 jam setelahnya; hanya menu yang benar-benar
 * dipesan dan tidak dibatalkan; satu menu sekali per kunjungan (unique index). Teks kosong = hanya bintang
 * (`status_analisis: tanpa_ulasan`). Ulasan yang disembunyikan manager tidak dihitung dan tidak ditampilkan.
 *
 * Sentimen ulasan berteks dianalisis layanan AI (POST /ai/menu-review/analyze, batas 10 detik) di belakang layar
 * SETELAH tersimpan, sama persis dengan survei: tamu langsung mendapat "Terima kasih" walau AI mati. Gagal atau
 * jawaban tidak sesuai kontrak -> `gagal`, dicoba ulang pengecek berkala tiap 10 menit, maks 3 percobaan.
 * Yang dikirim ke AI hanya nama menu, bintang, dan teks ulasan (tanpa data kunjungan).
 */
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { MAKS_PERCOBAAN, SENTIMEN, panggilAi } from './survei.service.js';
import { BATAS_SURVEI_MS, tokenSah } from './pesanan.service.js';
import { bacaMenuBisaDiulas } from './ulasan-menu-dasar.js';

/**
 * Simpan ulasan beberapa menu sekaligus. `ulasan` = [{ menu_item_id, rating, ulasan? }] (sudah divalidasi route:
 * 1-30 item, menu_item_id unik, rating 1-5, teks maks 500). Semua tersimpan atau tidak sama sekali.
 */
export const kirimUlasanMenu = async (token, ulasan) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');

  const tersimpan = await db.transaction(async (trx) => {
    // Kunci kunjungan: kiriman bersamaan dari beberapa HP di meja yang sama diproses satu per satu
    const kunjungan = await trx('dining_sessions').where({ token }).forUpdate().first('id');
    if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');

    const tagihan = await trx('bills').where({ dining_session_id: kunjungan.id }).first('status', 'waktu_lunas');
    if (tagihan?.status !== 'lunas') throw HttpError.conflict('Ulasan menu bisa diisi setelah pembayaran selesai');
    if (Date.now() - new Date(tagihan.waktu_lunas).getTime() > BATAS_SURVEI_MS) {
      throw HttpError.conflict('Batas waktu pengisian ulasan sudah lewat');
    }

    const bisa = new Map((await bacaMenuBisaDiulas(kunjungan.id, trx)).map((m) => [m.menu_item_id, m.nama]));
    const sudah = new Map(
      (
        await trx('menu_reviews as r')
          .join('menu_items as m', 'm.id', 'r.menu_item_id')
          .where('r.dining_session_id', kunjungan.id)
          .select('m.id', 'm.nama')
      ).map((m) => [m.id, m.nama]),
    );

    const salah = [];
    ulasan.forEach((u, i) => {
      if (sudah.has(u.menu_item_id)) salah.push({ field: `ulasan[${i}].menu_item_id`, message: `${sudah.get(u.menu_item_id)} sudah diulas` });
      else if (!bisa.has(u.menu_item_id)) salah.push({ field: `ulasan[${i}].menu_item_id`, message: 'Menu ini tidak ada di pesananmu' });
    });
    if (salah.some((s) => s.message.endsWith('sudah diulas'))) {
      throw HttpError.conflict('Sebagian menu sudah diulas', salah);
    }
    if (salah.length > 0) throw HttpError.badRequest('Input tidak valid', salah);

    return trx('menu_reviews').insert(
      ulasan.map((u) => {
        const teks = u.ulasan?.trim() || null;
        return {
          dining_session_id: kunjungan.id,
          menu_item_id: u.menu_item_id,
          rating: u.rating,
          ulasan: teks,
          status_analisis: teks ? 'menunggu' : 'tanpa_ulasan',
        };
      }),
      ['id', 'status_analisis'],
    );
  });

  // Setelah commit: analisis berjalan di belakang layar, jawaban ke tamu tidak menunggu AI
  for (const r of tersimpan) if (r.status_analisis === 'menunggu') jalankanAnalisisUlasan(r.id);
  return { jumlah: tersimpan.length, pesan: 'Terima kasih atas ulasan menunya!' };
};

// ---- Analisis sentimen oleh layanan AI ----
const BATAS_WAKTU_AI_MS = 10_000;
const PANJANG_MODEL = 50;
const MAKS_PER_PUTARAN = 20;

/** Analisis yang sedang berjalan di belakang layar (tes menunggunya lewat tungguAnalisisUlasan) */
const berjalan = new Set();

/** Periksa ulang jawaban AI (kontrak layanan AI no. 10): sentimen dari daftar dan model_versi wajib */
const periksaJawaban = (jawaban) => {
  if (!SENTIMEN.includes(jawaban?.sentimen)) throw new Error('sentimen dari layanan AI tidak sesuai kontrak');
  const model = typeof jawaban.model_versi === 'string' ? jawaban.model_versi.trim().slice(0, PANJANG_MODEL) : '';
  if (!model) throw new Error('model_versi dari layanan AI kosong');
  return { sentimen: jawaban.sentimen, model };
};

/**
 * Analisis satu ulasan. Percobaan dihitung SEBELUM memanggil AI (server mati di tengah jalan tetap terhitung).
 * Mengembalikan status akhirnya, atau null kalau ulasan ini tidak perlu (lagi) dianalisis.
 */
export const analisisUlasanMenu = async (id) => {
  const [ulasan] = await db('menu_reviews')
    .where({ id })
    .whereIn('status_analisis', ['menunggu', 'gagal'])
    .where('percobaan_analisis', '<', MAKS_PERCOBAAN)
    .update({ percobaan_analisis: db.raw('percobaan_analisis + 1') })
    .returning(['id', 'menu_item_id', 'rating', 'ulasan']);
  if (!ulasan) return null;

  try {
    const { nama } = await db('menu_items').where({ id: ulasan.menu_item_id }).first('nama');
    const jawaban = await panggilAi(
      '/ai/menu-review/analyze',
      { review_id: ulasan.id, nama_menu: nama, rating: ulasan.rating, ulasan: ulasan.ulasan },
      BATAS_WAKTU_AI_MS,
    );
    const hasil = periksaJawaban(jawaban);
    await db('menu_reviews').where({ id }).update({
      sentimen: hasil.sentimen,
      model_analisis: hasil.model,
      waktu_dianalisis: db.fn.now(),
      status_analisis: 'selesai',
      updated_at: db.fn.now(),
    });
    return 'selesai';
  } catch (err) {
    await db('menu_reviews').where({ id }).update({ status_analisis: 'gagal', updated_at: db.fn.now() });
    if (!env.isTest) console.warn(`[ulasan-menu] analisis ulasan ${id} gagal: ${err.message}`);
    return 'gagal';
  }
};

/** Mulai analisis tanpa ditunggu */
const jalankanAnalisisUlasan = (id) => {
  const janji = analisisUlasanMenu(id)
    .catch((err) => {
      if (!env.isTest) console.error(`[ulasan-menu] analisis ulasan ${id} error`, err);
    })
    .finally(() => berjalan.delete(janji));
  berjalan.add(janji);
};

/** Khusus tes: tunggu semua analisis di belakang layar selesai */
export const tungguAnalisisUlasan = () => Promise.allSettled([...berjalan]);

/**
 * Pengecek berkala (tiap 10 menit): ulasan `gagal`, atau `menunggu` lebih dari 2 menit (server sempat mati), yang
 * percobaannya belum 3. Satu per satu supaya layanan AI tidak dibanjiri. `hanyaId` khusus tes.
 */
export const analisisUlasanTertunda = async ({ hanyaId } = {}) => {
  const daftar = await db('menu_reviews')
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
  for (const id of daftar) hasil.push(await analisisUlasanMenu(id));
  return hasil;
};

/**
 * GET /public/menu/:id/reviews?page=&limit=: ulasan berteks satu menu yang tidak disembunyikan, terbaru di atas.
 * Tanpa meja, nama, atau data kunjungan (anonim). 404 kalau menu tidak ada atau tidak dijual.
 */
export const daftarUlasanPublik = async (idMenu, { page = 1, limit = 10 } = {}) => {
  const menu = await db('menu_items').where({ id: idMenu, aktif: true }).first('id');
  if (!menu) throw HttpError.notFound('Menu tidak ditemukan');

  const dasar = () => db('menu_reviews').where({ menu_item_id: idMenu, disembunyikan: false }).whereNotNull('ulasan');
  const [baris, { total }] = await Promise.all([
    dasar()
      .orderBy([{ column: 'created_at', order: 'desc' }, { column: 'id', order: 'desc' }])
      .limit(limit)
      .offset((page - 1) * limit)
      .select('id', 'rating', 'ulasan', 'created_at'),
    dasar().first(db.raw('count(*)::int AS total')),
  ]);
  return {
    items: baris.map((b) => ({ id: b.id, rating: b.rating, ulasan: b.ulasan, waktu: b.created_at })),
    meta: { page, limit, total },
  };
};
