/**
 * Ulasan dan rating per menu (docs/kontrak-api.md, 30 Nov 2026):
 *   POST /public/sessions/:token/menu-reviews   tamu mengulas menu yang dipesan (setelah lunas, maks 24 jam)
 *   GET  /public/menu/:id/reviews               teks ulasan satu menu untuk pelanggan, terbaru di atas
 *
 * Aturan (sama dengan survei): hanya setelah tagihan lunas, paling lambat 24 jam setelahnya; hanya menu yang benar-benar
 * dipesan dan tidak dibatalkan; satu menu sekali per kunjungan (unique index). Teks kosong = hanya bintang
 * (`status_analisis: tanpa_ulasan`). Ulasan yang disembunyikan manager tidak dihitung dan tidak ditampilkan.
 * Analisis sentimen oleh layanan AI menyusul: sementara ulasan berteks berstatus `menunggu`.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { BATAS_SURVEI_MS, tokenSah } from './pesanan.service.js';
import { bacaMenuBisaDiulas } from './ulasan-menu-dasar.js';

/**
 * Simpan ulasan beberapa menu sekaligus. `ulasan` = [{ menu_item_id, rating, ulasan? }] (sudah divalidasi route:
 * 1-30 item, menu_item_id unik, rating 1-5, teks maks 500). Semua tersimpan atau tidak sama sekali.
 */
export const kirimUlasanMenu = async (token, ulasan) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');

  const jumlah = await db.transaction(async (trx) => {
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

    await trx('menu_reviews').insert(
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
    );
    return ulasan.length;
  });

  return { jumlah, pesan: 'Terima kasih atas ulasan menunya!' };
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
