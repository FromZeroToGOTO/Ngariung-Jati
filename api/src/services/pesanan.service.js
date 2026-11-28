/**
 * Pesanan (tabel `orders` + `order_items`, kontrak API kelompok F dan G).
 *
 * Aturan yang dijaga di sini:
 *   - Pesanan hanya untuk kunjungan `aktif` yang belum punya tagihan. Kunjungan dikunci (FOR UPDATE) selama
 *     transaksi, jadi pesanan tidak bisa menyelinap bersamaan dengan "selesaikan kunjungan" atau buat tagihan.
 *   - QR meja tidak membuat kunjungan: meja harus dibuka penerima tamu dulu (POST /sessions). Scan di meja
 *     tambahan (gabung meja) diarahkan ke kunjungan meja utama.
 *   - Semua menu harus bisa dipesan (menu dan ukuran aktif + tersedia). Satu saja habis -> SEMUA ditolak,
 *     dengan daftar menu yang habis per baris (errors).
 *   - Nama dan harga DISALIN ke order_items, jadi tagihan lama tidak berubah saat harga menu diubah.
 *   - Pesanan langsung `diterima` dan masuk dapur (BR-08), lalu dikabarkan ke dapur dan waiters (pesanan:baru)
 *     setelah transaksi selesai.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_STAF } from '../realtime/socket.js';
import { bacaMejaKunjungan } from './kunjungan.service.js';

export const PESAN_MEJA_BELUM_DIBUKA = 'Meja belum dibuka. Silakan hubungi pelayan.';
const PESAN_TAGIHAN_SUDAH_DIBUAT = 'Tagihan sudah dibuat. Atur ulang pembagian untuk menambah pesanan';

/** Token publik (qr_token, token kunjungan) selalu acak base64url; bentuk lain pasti tidak ada */
const POLA_TOKEN = /^[A-Za-z0-9_-]{16,100}$/;
export const tokenSah = (token) => typeof token === 'string' && POLA_TOKEN.test(token);

/** Meja aktif dari QR, beserta id meja utamanya (meja tambahan gabung meja menunjuk ke meja utama) */
const cariMejaDariQr = async (qrToken, koneksi = db) => {
  if (!tokenSah(qrToken)) return null;
  const meja = await koneksi('tables').where({ qr_token: qrToken, aktif: true }).first('id', 'nomor', 'area', 'gabung_dengan');
  return meja ? { ...meja, utama: meja.gabung_dengan ?? meja.id } : null;
};

const namaMenuLengkap = (namaMenu, namaVarian) => (namaVarian === 'Reguler' ? namaMenu : `${namaMenu} (${namaVarian})`);

/**
 * Kartu Kitchen Display (item GET /kitchen/orders, juga isi event pesanan:baru). Tanpa harga.
 * meja = daftar nomor meja kunjungan, items = baris order_items pesanan ini.
 */
export const bentukKartuDapur = (pesanan, meja, items, { sekarang = Date.now(), batasTerlambatMenit = null } = {}) => {
  const umur = Math.max(0, Math.floor((sekarang - new Date(pesanan.waktu_masuk_dapur).getTime()) / 60_000));
  return {
    id: pesanan.id,
    meja,
    sumber: pesanan.sumber,
    waktu_masuk_dapur: pesanan.waktu_masuk_dapur,
    umur_menit: umur,
    terlambat: batasTerlambatMenit !== null && !['siap_saji', 'disajikan'].includes(pesanan.status) && umur > batasTerlambatMenit,
    catatan: pesanan.catatan,
    items: items.map((i) => ({
      id: i.id,
      nama_menu: i.nama_menu,
      nama_varian: i.nama_varian,
      jumlah: i.jumlah,
      catatan: i.catatan,
      dibatalkan: i.dibatalkan,
    })),
  };
};

/**
 * Buat satu pesanan. Dipakai QR meja (qrToken) dan waiters (idKunjungan, idStaf).
 * items = [{ menu_variant_id, jumlah, catatan? }] (sudah divalidasi route).
 * Mengembalikan bentuk 201 kontrak: { id, meja, status, waktu_masuk_dapur, items, total }.
 */
export const buatPesanan = async ({ qrToken, idKunjungan, items, catatan, sumber, idStaf = null }) => {
  const hasil = await db.transaction(async (trx) => {
    let kunjungan;
    if (qrToken !== undefined) {
      const meja = await cariMejaDariQr(qrToken, trx);
      if (!meja) throw HttpError.notFound('QR meja tidak dikenali');
      kunjungan = await trx('dining_sessions').where({ table_id: meja.utama, status: 'aktif' }).forUpdate().first();
      if (!kunjungan) throw HttpError.conflict(PESAN_MEJA_BELUM_DIBUKA);
    } else {
      kunjungan = await trx('dining_sessions').where({ id: idKunjungan }).forUpdate().first();
      if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');
      if (kunjungan.status !== 'aktif') throw HttpError.conflict('Kunjungan sudah selesai');
    }

    const tagihan = await trx('bills').where({ dining_session_id: kunjungan.id }).first('id');
    if (tagihan) throw HttpError.conflict(PESAN_TAGIHAN_SUDAH_DIBUAT);

    // FOR SHARE: dapur yang menekan "habis" di saat yang sama menunggu sampai pesanan ini tersimpan
    const varian = await trx('menu_variants as v')
      .join('menu_items as m', 'm.id', 'v.menu_item_id')
      .whereIn('v.id', [...new Set(items.map((i) => i.menu_variant_id))])
      .forShare()
      .select(
        'v.id',
        'v.nama as nama_varian',
        'v.harga',
        'v.aktif as varian_aktif',
        'v.tersedia as varian_tersedia',
        'm.nama as nama_menu',
        'm.aktif as menu_aktif',
        'm.tersedia as menu_tersedia',
      );
    const perId = new Map(varian.map((v) => [v.id, v]));

    const tidakAda = items
      .map((item, i) => (perId.has(item.menu_variant_id) ? null : { field: `items[${i}].menu_variant_id`, message: 'Menu tidak ditemukan' }))
      .filter(Boolean);
    if (tidakAda.length > 0) throw HttpError.badRequest('Input tidak valid', tidakAda);

    const habis = items
      .map((item, i) => {
        const v = perId.get(item.menu_variant_id);
        const bisa = v.menu_aktif && v.menu_tersedia && v.varian_aktif && v.varian_tersedia;
        return bisa ? null : { field: `items[${i}]`, message: `${namaMenuLengkap(v.nama_menu, v.nama_varian)} sedang habis` };
      })
      .filter(Boolean);
    if (habis.length > 0) throw HttpError.conflict('Beberapa menu sedang habis', habis);

    const [pesanan] = await trx('orders')
      .insert({
        dining_session_id: kunjungan.id,
        sumber,
        dicatat_oleh: idStaf,
        status: 'diterima',
        catatan: catatan || null,
        waktu_masuk_dapur: trx.fn.now(),
      })
      .returning('*');

    const isi = await trx('order_items')
      .insert(
        items.map((item) => {
          const v = perId.get(item.menu_variant_id);
          return {
            order_id: pesanan.id,
            menu_variant_id: v.id,
            nama_menu: v.nama_menu,
            nama_varian: v.nama_varian,
            harga_satuan: v.harga,
            jumlah: item.jumlah,
            catatan: item.catatan || null,
          };
        }),
      )
      .returning('*');

    const meja = (await bacaMejaKunjungan([kunjungan.table_id], trx)).get(kunjungan.table_id);
    return { pesanan, isi, meja };
  });

  const { pesanan, isi, meja } = hasil;
  // Kabar ke dapur dan waiters setelah transaksi selesai (target tampil di KDS < 5 detik)
  emitTo([ROOM_STAF.dapur, ROOM_STAF.waiters], 'pesanan:baru', bentukKartuDapur(pesanan, meja.map((m) => m.nomor), isi));

  const items2 = isi.map((i) => ({
    id: i.id,
    nama_menu: i.nama_menu,
    nama_varian: i.nama_varian,
    harga_satuan: i.harga_satuan,
    jumlah: i.jumlah,
    subtotal: i.harga_satuan * i.jumlah,
    catatan: i.catatan,
  }));
  return {
    id: pesanan.id,
    meja: meja[0]?.nomor ?? null,
    status: pesanan.status,
    waktu_masuk_dapur: pesanan.waktu_masuk_dapur,
    items: items2,
    total: items2.reduce((s, i) => s + i.subtotal, 0),
  };
};

// ------------------------------------------------------------------ halaman pelanggan

/** GET /public/tables/:qr_token: meja dari QR dan kunjungan aktifnya (kalau sudah dibuka penerima tamu) */
export const lihatMejaPublik = async (qrToken) => {
  const meja = await cariMejaDariQr(qrToken);
  if (!meja) throw HttpError.notFound('QR meja tidak dikenali');

  const kunjungan = await db('dining_sessions').where({ table_id: meja.utama, status: 'aktif' }).first();
  const tagihan = kunjungan ? await db('bills').where({ dining_session_id: kunjungan.id }).first('id') : null;

  return {
    meja: { nomor: meja.nomor, area: meja.area },
    kunjungan: kunjungan
      ? {
          token: kunjungan.token,
          link_kunjungan: `/kunjungan/${kunjungan.token}`,
          jumlah_orang: kunjungan.jumlah_orang,
          waktu_duduk: kunjungan.waktu_duduk,
        }
      : null,
    bisa_pesan: Boolean(kunjungan) && !tagihan,
    ...(!kunjungan && { pesan: PESAN_MEJA_BELUM_DIBUKA }),
  };
};

const BATAS_SURVEI_MS = 24 * 60 * 60 * 1000;

/**
 * GET /public/sessions/:token: meja, semua pesanan (yang batal tetap tampil tetapi tidak dihitung),
 * total sementara, status tagihan, dan apa yang boleh dilakukan pelanggan sekarang.
 */
export const lihatKunjunganPublik = async (token) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');
  const kunjungan = await db('dining_sessions').where({ token }).first();
  if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');

  const [mejaPeta, pesanan, tagihan, survei] = await Promise.all([
    bacaMejaKunjungan([kunjungan.table_id]),
    db('orders').where({ dining_session_id: kunjungan.id }).whereNot('status', 'pre_order').orderBy('id'),
    db('bills').where({ dining_session_id: kunjungan.id }).first('status', 'waktu_lunas'),
    db('surveys').where({ dining_session_id: kunjungan.id }).first('id'),
  ]);
  const isi = pesanan.length
    ? await db('order_items')
        .whereIn(
          'order_id',
          pesanan.map((p) => p.id),
        )
        .orderBy('id')
    : [];

  const daftar = pesanan.map((p) => {
    const items = isi
      .filter((i) => i.order_id === p.id)
      .map((i) => ({
        id: i.id,
        nama_menu: i.nama_menu,
        nama_varian: i.nama_varian,
        harga_satuan: i.harga_satuan,
        jumlah: i.jumlah,
        subtotal: i.harga_satuan * i.jumlah,
        catatan: i.catatan,
        dibatalkan: i.dibatalkan,
        ...(i.dibatalkan && { alasan_batal: i.alasan_batal }),
      }));
    const batal = p.status === 'dibatalkan';
    return {
      id: p.id,
      sumber: p.sumber,
      status: p.status,
      waktu_masuk_dapur: p.waktu_masuk_dapur,
      ...(batal && { alasan_batal: p.alasan_batal }),
      catatan: p.catatan,
      items,
      total: batal ? 0 : items.filter((i) => !i.dibatalkan).reduce((s, i) => s + i.subtotal, 0),
    };
  });

  const aktif = kunjungan.status === 'aktif';
  const totalSementara = daftar.reduce((s, p) => s + p.total, 0);
  const semuaSelesai = daftar.every((p) => ['disajikan', 'dibatalkan'].includes(p.status));

  return {
    meja: (mejaPeta.get(kunjungan.table_id) ?? []).map((m) => m.nomor),
    status: kunjungan.status,
    jumlah_orang: kunjungan.jumlah_orang,
    waktu_duduk: kunjungan.waktu_duduk,
    waktu_selesai: kunjungan.waktu_selesai,
    pesanan: daftar,
    total_sementara: totalSementara,
    status_tagihan: tagihan?.status ?? 'belum_ada',
    bisa_pesan: aktif && !tagihan,
    bisa_minta_tagihan: aktif && !tagihan && totalSementara > 0 && semuaSelesai,
    bisa_survei:
      tagihan?.status === 'lunas' && !survei && Date.now() - new Date(tagihan.waktu_lunas).getTime() <= BATAS_SURVEI_MS,
  };
};
