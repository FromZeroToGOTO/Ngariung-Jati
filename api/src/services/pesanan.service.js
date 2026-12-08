/**
 * Pesanan (tabel `orders` + `order_items`, kontrak API kelompok F dan G).
 *
 * Aturan yang dijaga di sini:
 *   - Pesanan hanya untuk kunjungan `aktif` yang tagihannya belum terkunci (belum ada yang dibayar). Tagihan yang
 *     belum dibayar dibuka ulang di transaksi yang sama (aturan-tagihan.js). Kunjungan dikunci (FOR UPDATE) selama
 *     transaksi, jadi pesanan tidak bisa menyelinap bersamaan dengan "selesaikan kunjungan" atau buat tagihan.
 *   - QR meja tidak membuat kunjungan: meja harus dibuka penerima tamu dulu (POST /sessions). Scan di meja
 *     tambahan (gabung meja) diarahkan ke kunjungan meja utama.
 *   - PIN kunjungan (K3, 30 Nov): QR meja permanen, jadi token kunjungan hanya diberikan setelah PIN benar, dan
 *     pesanan lewat QR wajib membawa token kunjungan aktif meja itu. Tamu sebelumnya yang menyimpan link QR tidak
 *     bisa membuka atau memesan untuk grup berikutnya.
 *   - Semua menu harus bisa dipesan (menu dan ukuran aktif + tersedia). Satu saja habis -> SEMUA ditolak,
 *     dengan daftar menu yang habis per baris (errors).
 *   - Nama dan harga DISALIN ke order_items, jadi tagihan lama tidak berubah saat harga menu diubah.
 *   - Pesanan langsung `diterima` dan masuk dapur (BR-08), lalu dikabarkan setelah transaksi selesai: ke dapur dan
 *     waiters (pesanan:baru), dan ke semua HP di meja itu (pesanan:status), bukan hanya HP yang memesan.
 */
import crypto from 'node:crypto';
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, roomKunjungan, ROOM_STAF } from '../realtime/socket.js';
import { formatNomorAntrean } from './antrean.service.js';
import { bacaTagihanKunjungan, bukaUlangTagihan, kabarkanTagihanDibukaUlang } from './aturan-tagihan.js';
import { kabarkanStok, kembalikanStokBatal, kunciUkuranMenu, kurangiStokPesanan } from './stok.service.js';
import { bacaMejaKunjungan, bacaNomorMejaKunjungan } from './kunjungan.service.js';
import { bacaPanggilanTerbuka } from './panggilan-terbuka.js';
import { bacaMenuBisaDiulas } from './ulasan-menu-dasar.js';
import { bacaPreOrderMenunggu } from './pre-order-antrean.js';
import { bacaPengaturan } from './settings.service.js';

export const PESAN_MEJA_BELUM_DIBUKA = 'Meja belum dibuka. Silakan hubungi pelayan.';
export const PESAN_PIN_SALAH = 'PIN salah. Tanyakan PIN meja ke pelayan';
export const PESAN_PERLU_PIN = 'Scan QR di meja dan masukkan PIN dari pelayan untuk memesan';

/** Token publik (qr_token, token kunjungan) selalu acak base64url; bentuk lain pasti tidak ada */
const POLA_TOKEN = /^[A-Za-z0-9_-]{16,100}$/;
export const tokenSah = (token) => typeof token === 'string' && POLA_TOKEN.test(token);

/** Bandingkan rahasia (PIN, token kunjungan) dengan waktu pemeriksaan yang sama, cocok atau tidak */
const samaPersis = (diberikan, tersimpan) => {
  if (typeof diberikan !== 'string' || typeof tersimpan !== 'string') return false;
  const a = Buffer.from(diberikan);
  const b = Buffer.from(tersimpan);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/** Meja aktif dari QR, beserta id meja utamanya (meja tambahan gabung meja menunjuk ke meja utama) */
const cariMejaDariQr = async (qrToken, koneksi = db) => {
  if (!tokenSah(qrToken)) return null;
  const meja = await koneksi('tables').where({ qr_token: qrToken, aktif: true }).first('id', 'nomor', 'area', 'gabung_dengan');
  return meja ? { ...meja, utama: meja.gabung_dengan ?? meja.id } : null;
};

const namaMenuLengkap = (namaMenu, namaVarian) => (namaVarian === 'Reguler' ? namaMenu : `${namaMenu} (${namaVarian})`);

/**
 * Varian yang dipesan beserta menunya. FOR SHARE: dapur yang menekan "habis" di saat yang sama menunggu sampai
 * pesanan ini tersimpan. Mengembalikan Map id varian -> varian.
 */
const ambilVarian = async (trx, idVarian) => {
  const varian = await trx('menu_variants as v')
    .join('menu_items as m', 'm.id', 'v.menu_item_id')
    .whereIn('v.id', [...new Set(idVarian)])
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
  return new Map(varian.map((v) => [v.id, v]));
};

const bisaDipesan = (v) => v.menu_aktif && v.menu_tersedia && v.varian_aktif && v.varian_tersedia;

/**
 * Periksa isi pesanan baru (QR meja, waiters, pre-order): semua menu dikenal (400) dan bisa dipesan. Satu saja
 * habis -> SEMUA ditolak (409) dengan daftar menu yang habis per baris. Mengembalikan Map id varian -> varian.
 */
export const periksaMenuPesanan = async (trx, items) => {
  const perId = await ambilVarian(
    trx,
    items.map((i) => i.menu_variant_id),
  );

  const tidakAda = items
    .map((item, i) => (perId.has(item.menu_variant_id) ? null : { field: `items[${i}].menu_variant_id`, message: 'Menu tidak ditemukan' }))
    .filter(Boolean);
  if (tidakAda.length > 0) throw HttpError.badRequest('Input tidak valid', tidakAda);

  const habis = items
    .map((item, i) => {
      const v = perId.get(item.menu_variant_id);
      return bisaDipesan(v) ? null : { field: `items[${i}]`, message: `${namaMenuLengkap(v.nama_menu, v.nama_varian)} sedang habis` };
    })
    .filter(Boolean);
  if (habis.length > 0) throw HttpError.conflict('Beberapa menu sedang habis', habis);
  return perId;
};

/** Baris order_items untuk pesanan baru: nama dan harga DISALIN dari menu saat dipesan */
export const barisIsiPesanan = (idPesanan, items, perId) =>
  items.map((item) => {
    const v = perId.get(item.menu_variant_id);
    return {
      order_id: idPesanan,
      menu_variant_id: v.id,
      nama_menu: v.nama_menu,
      nama_varian: v.nama_varian,
      harga_satuan: v.harga,
      jumlah: item.jumlah,
      catatan: item.catatan || null,
    };
  });

/**
 * Menu di pesanan yang sudah tersimpan (pre-order yang akan dikirim ke dapur) yang sekarang habis:
 * [{ field: 'items[1]', message, order_item_id }], urutan sama dengan isi pesanan. Menu yang sudah dibatalkan dilewati.
 */
export const menuPesananYangHabis = async (trx, isi) => {
  const perId = await ambilVarian(
    trx,
    isi.filter((i) => !i.dibatalkan).map((i) => i.menu_variant_id),
  );
  return isi
    .map((item, i) => {
      if (item.dibatalkan) return null;
      const v = perId.get(item.menu_variant_id);
      if (v && bisaDipesan(v)) return null;
      return {
        field: `items[${i}]`,
        message: `${namaMenuLengkap(item.nama_menu, item.nama_varian)} sedang habis`,
        order_item_id: item.id,
      };
    })
    .filter(Boolean);
};

/**
 * Kartu Kitchen Display (item GET /kitchen/orders, juga isi event pesanan:baru). Tanpa harga.
 * meja = daftar nomor meja kunjungan, items = baris order_items pesanan ini.
 */
/** Lama siap saji satu menu (revisi 8 Des): dari pesanan masuk dapur sampai menu dicentang, dalam menit */
export const lamaSiapMenit = (waktuMasukDapur, waktuSiap) =>
  waktuMasukDapur && waktuSiap
    ? Math.max(0, Math.round((new Date(waktuSiap).getTime() - new Date(waktuMasukDapur).getTime()) / 60_000))
    : null;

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
      waktu_siap: i.waktu_siap ?? null,
      lama_siap_menit: lamaSiapMenit(pesanan.waktu_masuk_dapur, i.waktu_siap),
    })),
  };
};

/**
 * Buat satu pesanan. Dipakai QR meja (qrToken + tokenKunjungan dari PIN) dan waiters (idKunjungan, idStaf).
 * items = [{ menu_variant_id, jumlah, catatan? }] (sudah divalidasi route). `peranStaf` = peran pencatat (stok).
 * Stok porsi (migration 013) berkurang di transaksi yang sama; melebihi sisa -> 409.
 * Mengembalikan bentuk 201 kontrak: { id, meja, status, waktu_masuk_dapur, items, total }.
 */
export const buatPesanan = async ({ qrToken, tokenKunjungan, idKunjungan, items, catatan, sumber, idStaf = null, peranStaf = null }) => {
  const hasil = await db.transaction(async (trx) => {
    let kunjungan;
    if (qrToken !== undefined) {
      const meja = await cariMejaDariQr(qrToken, trx);
      if (!meja) throw HttpError.notFound('QR meja tidak dikenali');
      kunjungan = await trx('dining_sessions').where({ table_id: meja.utama, status: 'aktif' }).forUpdate().first();
      if (!kunjungan) throw HttpError.conflict(PESAN_MEJA_BELUM_DIBUKA);
      // Diperiksa lagi setelah kunjungan dikunci: token harus milik kunjungan yang SEDANG aktif di meja ini (K3)
      if (!samaPersis(tokenKunjungan, kunjungan.token)) throw HttpError.forbidden(PESAN_PERLU_PIN);
    } else {
      kunjungan = await trx('dining_sessions').where({ id: idKunjungan }).forUpdate().first();
      if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');
      if (kunjungan.status !== 'aktif') throw HttpError.conflict('Kunjungan sudah selesai');
    }

    // Tagihan lunas / sebagian dibayar -> 409. Belum dibayar -> dibuka ulang (ikut batal kalau transaksi ini gagal)
    const tagihanDibukaUlang = await bukaUlangTagihan(trx, kunjungan.id);

    await kunciUkuranMenu(
      trx,
      items.map((i) => i.menu_variant_id),
    );
    const perId = await periksaMenuPesanan(trx, items);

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

    const isi = await trx('order_items').insert(barisIsiPesanan(pesanan.id, items, perId)).returning('*');
    // Tanpa id baris: kalau stok kurang, transaksi batal dan baris itu tidak pernah ada (beda dengan pre-order)
    const stok = await kurangiStokPesanan(
      trx,
      pesanan.id,
      isi.map(({ menu_variant_id, jumlah, nama_menu, nama_varian }) => ({ menu_variant_id, jumlah, nama_menu, nama_varian })),
      { id: idStaf, peran: peranStaf ?? 'pelanggan' },
    );

    const meja = (await bacaMejaKunjungan([kunjungan.table_id], trx)).get(kunjungan.table_id);
    return { pesanan, isi, meja, tagihanDibukaUlang, stok };
  });

  const { pesanan, isi, meja, tagihanDibukaUlang, stok } = hasil;
  await kabarkanStok(stok);
  const nomorMeja = meja.map((m) => m.nomor);
  if (tagihanDibukaUlang) kabarkanTagihanDibukaUlang(tagihanDibukaUlang, pesanan.dining_session_id, nomorMeja);
  // Kabar ke dapur dan waiters setelah transaksi selesai (target tampil di KDS < 5 detik)
  emitTo([ROOM_STAF.dapur, ROOM_STAF.waiters], 'pesanan:baru', bentukKartuDapur(pesanan, nomorMeja, isi));
  // HP lain di meja yang sama ikut memuat ulang daftar pesanan, supaya tidak ada yang memesan dobel
  // (sama dengan pre-order yang dikirim ke dapur, pre-order.service.js)
  emitTo(roomKunjungan(pesanan.dining_session_id), 'pesanan:status', isiStatus(pesanan, nomorMeja));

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

/** Meja dari QR dan kunjungan aktifnya, tanpa kunci (meja tambahan gabung meja -> kunjungan meja utama). 404 kalau QR salah */
const bacaMejaDanKunjungan = async (qrToken) => {
  const meja = await cariMejaDariQr(qrToken);
  if (!meja) throw HttpError.notFound('QR meja tidak dikenali');
  const kunjungan = await db('dining_sessions')
    .where({ table_id: meja.utama, status: 'aktif' })
    .first('id', 'token', 'pin', 'jumlah_orang', 'waktu_duduk');
  return { meja, kunjungan };
};

/**
 * GET /public/tables/:qr_token: meja dari QR dan apakah sudah dibuka penerima tamu.
 * Token kunjungan TIDAK dikirim (K3): QR meja permanen, jadi token hanya diberikan setelah PIN benar.
 */
export const lihatMejaPublik = async (qrToken) => {
  const { meja, kunjungan } = await bacaMejaDanKunjungan(qrToken);
  return {
    meja: { nomor: meja.nomor, area: meja.area },
    kunjungan_aktif: Boolean(kunjungan),
    ...(!kunjungan && { pesan: PESAN_MEJA_BELUM_DIBUKA }),
  };
};

/** POST /public/tables/:qr_token/access: tukar PIN kunjungan aktif meja ini dengan token kunjungannya */
export const aksesMejaDenganPin = async (qrToken, pin) => {
  const { meja, kunjungan } = await bacaMejaDanKunjungan(qrToken);
  if (!kunjungan) throw HttpError.conflict(PESAN_MEJA_BELUM_DIBUKA);
  if (!samaPersis(pin, kunjungan.pin)) throw HttpError.forbidden(PESAN_PIN_SALAH);
  return {
    meja: { nomor: meja.nomor, area: meja.area },
    kunjungan: {
      token: kunjungan.token,
      link_kunjungan: `/kunjungan/${kunjungan.token}`,
      jumlah_orang: kunjungan.jumlah_orang,
      waktu_duduk: kunjungan.waktu_duduk,
    },
  };
};

/**
 * Pemeriksaan awal POST /public/tables/:qr_token/orders, SEBELUM batas 429 dihitung: hanya HP yang membawa token
 * kunjungan aktif meja ini (didapat lewat PIN) yang memakai jatah pesanan, jadi orang luar tidak bisa mengunci meja.
 * buatPesanan memeriksa ulang setelah kunjungan dikunci.
 */
export const periksaAksesPesananQr = async (qrToken, tokenKunjungan) => {
  const { kunjungan } = await bacaMejaDanKunjungan(qrToken);
  if (!kunjungan) throw HttpError.conflict(PESAN_MEJA_BELUM_DIBUKA);
  if (!samaPersis(tokenKunjungan, kunjungan.token)) throw HttpError.forbidden(PESAN_PERLU_PIN);
};

/** Survei bisa diisi paling lambat 24 jam setelah lunas (kontrak kelompok I) */
export const BATAS_SURVEI_MS = 24 * 60 * 60 * 1000;

/**
 * GET /public/sessions/:token: meja, semua pesanan (yang batal tetap tampil tetapi tidak dihitung),
 * total sementara, status tagihan, dan apa yang boleh dilakukan pelanggan sekarang.
 */
export const lihatKunjunganPublik = async (token) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');
  const kunjungan = await db('dining_sessions').where({ token }).first();
  if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');

  const [mejaPeta, pesanan, tagihan, survei, preOrder] = await Promise.all([
    bacaNomorMejaKunjungan([kunjungan.id]),
    db('orders').where({ dining_session_id: kunjungan.id }).whereNot('status', 'pre_order').orderBy('id'),
    bacaTagihanKunjungan(db, kunjungan.id),
    db('surveys').where({ dining_session_id: kunjungan.id }).first('id'),
    bacaPreOrderMenunggu(kunjungan.queue_entry_id),
  ]);
  const preOrderMenunggu = Boolean(preOrder);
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
        ...(i.dibatalkan && { alasan_batal: i.alasan_batal, dibatalkan_peran: i.dibatalkan_peran }),
      }));
    const batal = p.status === 'dibatalkan';
    return {
      id: p.id,
      sumber: p.sumber,
      status: p.status,
      waktu_masuk_dapur: p.waktu_masuk_dapur,
      ...(batal && { alasan_batal: p.alasan_batal, dibatalkan_peran: p.dibatalkan_peran }),
      catatan: p.catatan,
      items,
      total: batal ? 0 : items.filter((i) => !i.dibatalkan).reduce((s, i) => s + i.subtotal, 0),
    };
  });

  const aktif = kunjungan.status === 'aktif';
  const totalSementara = daftar.reduce((s, p) => s + p.total, 0);
  const semuaSelesai = daftar.every((p) => ['disajikan', 'dibatalkan'].includes(p.status));
  // Tagihan yang dibuka ulang karena pesanan tambahan = belum ada tagihan bagi tamu (diminta lagi setelah disajikan)
  const tagihanBerlaku = tagihan?.berlaku ? tagihan : null;
  // Jendela ulasan sama dengan survei: setelah lunas, paling lama 24 jam
  const bisaUlas = tagihan?.status === 'lunas' && Date.now() - new Date(tagihan.waktu_lunas).getTime() <= BATAS_SURVEI_MS;

  return {
    meja: mejaPeta.get(kunjungan.id) ?? [],
    status: kunjungan.status,
    jumlah_orang: kunjungan.jumlah_orang,
    waktu_duduk: kunjungan.waktu_duduk,
    waktu_selesai: kunjungan.waktu_selesai,
    pesanan: daftar,
    total_sementara: totalSementara,
    status_tagihan: tagihanBerlaku?.status ?? 'belum_ada',
    // Tagihan yang belum dibayar tidak menghalangi pesanan tambahan (tagihannya dibuka ulang)
    bisa_pesan: aktif && !tagihan?.terkunci,
    // Pre-order dari waiting list yang belum dikirim ke dapur juga harus selesai dulu sebelum tagihan dibuat
    bisa_minta_tagihan: aktif && !tagihanBerlaku && totalSementara > 0 && semuaSelesai && !preOrderMenunggu,
    pre_order_menunggu: preOrderMenunggu,
    // Revisi 7 Des: isi pre-order yang belum dikirim + permintaan waiters, supaya tamu bisa mengirim / mengubah /
    // membatalkan sendiri dari HP (null kalau tidak ada)
    pre_order: aktif ? preOrder : null,
    bisa_survei:
      tagihan?.status === 'lunas' && !survei && Date.now() - new Date(tagihan.waktu_lunas).getTime() <= BATAS_SURVEI_MS,
    // Supaya HP bisa menampilkan "terima kasih" (bukan formulir) saat halaman dibuka lagi
    survei_terisi: Boolean(survei),
    // Menu yang bisa diulas sekarang (setelah lunas, maks 24 jam, belum diulas), untuk formulir ulasan menu
    menu_bisa_diulas: bisaUlas ? await bacaMenuBisaDiulas(kunjungan.id) : [],
    // Panggilan pelayan yang belum ditangani (panggil-pelayan.service.js)
    panggil_pelayan: aktif ? await bacaPanggilanTerbuka(kunjungan.id) : null,
  };
};

// ------------------------------------------------------------------ Kitchen Display dan status pesanan

const STATUS_DAPUR = ['diterima', 'dimasak', 'siap_saji'];
const BATAS_TERLAMBAT_BAWAAN = 45;

/**
 * Perpindahan status yang boleh (kontrak G, "Status hanya bisa maju") dan peran yang melakukannya.
 * Manager boleh semuanya.
 */
const TRANSISI = {
  diterima: { dimasak: 'dapur', siap_saji: 'dapur' }, // diterima -> siap_saji: menu cepat, dua waktu sekaligus
  dimasak: { siap_saji: 'dapur' },
  siap_saji: { disajikan: 'waiters' },
};

/** Pesan untuk pelanggan yang mencoba membatalkan menu yang sudah mulai dimasak */
export const PESAN_SUDAH_DIMASAK = 'Menu sudah mulai dimasak. Panggil pelayan kalau ingin membatalkannya';

/**
 * Status yang masih boleh dibatalkan, per peran (kontrak G "PATCH /orders/:id/cancel").
 * Keputusan tim 1 Des: waiters, dapur, kasir, dan manager boleh menghapus menu sampai `disajikan` (habis, tidak
 * sampai ke meja, salah antar), dengan alasan wajib, selama tagihan belum dibayar (periksaBolehBatal).
 */
const SEMUA_STATUS_AKTIF = ['pre_order', 'diterima', 'dimasak', 'siap_saji', 'disajikan'];
const BOLEH_BATAL = {
  // Pelanggan dari HP meja: hanya selama dapur belum mulai memasak (salah pencet, tidak jadi)
  pelanggan: ['diterima'],
  waiters: SEMUA_STATUS_AKTIF,
  dapur: SEMUA_STATUS_AKTIF,
  kasir: SEMUA_STATUS_AKTIF,
  manager: SEMUA_STATUS_AKTIF,
};

const roomPesanan = (idKunjungan) => [
  ROOM_STAF.dapur,
  ROOM_STAF.waiters,
  ...(idKunjungan ? [roomKunjungan(idKunjungan)] : []),
];

const bacaBatasTerlambat = async () => {
  const pengaturan = await bacaPengaturan();
  const batas = Number(pengaturan['dapur.batas_terlambat_menit']);
  return Number.isInteger(batas) && batas > 0 ? batas : BATAS_TERLAMBAT_BAWAAN;
};

/**
 * GET /kitchen/orders: pesanan aktif dapur per kolom (diterima, dimasak, siap_saji), paling lama masuk di atas.
 * Kartu merah (terlambat) kalau lebih dari dapur.batas_terlambat_menit sejak masuk dapur dan belum siap.
 * Menu yang dibatalkan tetap ikut (dicoret di layar). Tanpa harga.
 */
export const daftarPesananDapur = async () => {
  const [batas, pesanan] = await Promise.all([
    bacaBatasTerlambat(),
    db('orders').whereIn('status', STATUS_DAPUR).orderBy([{ column: 'waktu_masuk_dapur' }, { column: 'id' }]),
  ]);
  const [isi, meja] = await Promise.all([
    pesanan.length
      ? db('order_items')
          .whereIn(
            'order_id',
            pesanan.map((p) => p.id),
          )
          .orderBy('id')
      : [],
    bacaNomorMejaKunjungan([...new Set(pesanan.map((p) => p.dining_session_id))]),
  ]);

  const sekarang = Date.now();
  const kolom = Object.fromEntries(STATUS_DAPUR.map((s) => [s, []]));
  for (const p of pesanan) {
    const items = isi.filter((i) => i.order_id === p.id);
    kolom[p.status].push(
      bentukKartuDapur(p, meja.get(p.dining_session_id) ?? [], items, { sekarang, batasTerlambatMenit: batas }),
    );
  }
  return { ...kolom, batas_terlambat_menit: batas };
};

const isiStatus = (p, meja) => ({
  id: p.id,
  meja,
  status: p.status,
  waktu_dimasak: p.waktu_dimasak,
  waktu_siap: p.waktu_siap,
  waktu_disajikan: p.waktu_disajikan,
});

/**
 * PATCH /orders/:id/status. Dapur: diterima -> dimasak -> siap_saji (atau langsung siap_saji).
 * Waiters: siap_saji -> disajikan. Waktu layanan diisi otomatis (data waktu layanan Project Plan).
 */
export const ubahStatusPesanan = async (id, statusBaru, user) => {
  const pesanan = await db.transaction(async (trx) => {
    const lama = await trx('orders').where({ id }).forUpdate().first();
    if (!lama) throw HttpError.notFound('Pesanan tidak ditemukan');

    const peranYangBoleh = TRANSISI[lama.status]?.[statusBaru];
    if (!peranYangBoleh) throw HttpError.conflict(`Status tidak bisa diubah dari ${lama.status} ke ${statusBaru}`);
    if (user.peran !== 'manager' && user.peran !== peranYangBoleh) throw HttpError.forbidden();

    const sekarang = trx.fn.now();
    const ubahan = { status: statusBaru };
    if (statusBaru === 'dimasak') ubahan.waktu_dimasak = sekarang;
    if (statusBaru === 'siap_saji') {
      ubahan.waktu_siap = sekarang;
      if (!lama.waktu_dimasak) ubahan.waktu_dimasak = sekarang;
    }
    if (statusBaru === 'disajikan') ubahan.waktu_disajikan = sekarang;

    const [baru] = await trx('orders').where({ id }).update(ubahan).returning('*');
    if (statusBaru === 'siap_saji') {
      await trx('order_items')
        .where({ order_id: id, dibatalkan: false })
        .whereNull('waktu_siap')
        .update({ waktu_siap: sekarang, siap_oleh: user.id ?? null });
    }
    return baru;
  });

  const meja = (await bacaNomorMejaKunjungan([pesanan.dining_session_id])).get(pesanan.dining_session_id) ?? [];
  const isi = isiStatus(pesanan, meja);
  emitTo(roomPesanan(pesanan.dining_session_id), 'pesanan:status', isi);
  if (pesanan.status === 'siap_saji') {
    const items = await db('order_items').where({ order_id: pesanan.id, dibatalkan: false }).orderBy('id');
    emitTo(ROOM_STAF.waiters, 'pesanan:siap', {
      id: pesanan.id,
      meja,
      items: items.map((i) => ({ nama_menu: i.nama_menu, nama_varian: i.nama_varian, jumlah: i.jumlah, catatan: i.catatan })),
    });
  }
  return isi;
};

/**
 * PATCH /orders/:id/items/:itemId/ready (revisi 8 Des, no. 8-10): dapur mencentang satu menu siap, atau membatalkan
 * centangnya (siap: false) kalau salah centang. Hanya selama pesanan diterima/dimasak; setelah "Siap saji" seluruh
 * pesanan, centang terkunci. Centang pertama pada pesanan yang masih `diterima` memindahkannya ke `dimasak`.
 * Kabar `pesanan:item_siap` ke dapur, waiters (bisa antar duluan), dan HP meja.
 */
export const tandaiItemSiap = async (idPesanan, idItem, siap, user) => {
  const { pesanan, item, mulaiMasak } = await db.transaction(async (trx) => {
    const lama = await trx('orders').where({ id: idPesanan }).forUpdate().first();
    if (!lama) throw HttpError.notFound('Pesanan tidak ditemukan');
    const item = await trx('order_items').where({ id: idItem, order_id: idPesanan }).first();
    if (!item) throw HttpError.notFound('Menu tidak ditemukan di pesanan ini');
    if (!['diterima', 'dimasak'].includes(lama.status)) {
      throw HttpError.conflict(
        lama.status === 'pre_order' ? 'Pre-order belum dikirim ke dapur' : 'Pesanan sudah siap saji, centang menu terkunci',
      );
    }
    if (item.dibatalkan) throw HttpError.conflict('Menu ini sudah dibatalkan');
    if (siap === Boolean(item.waktu_siap)) {
      throw HttpError.conflict(siap ? 'Menu ini sudah dicentang siap' : 'Menu ini belum dicentang');
    }

    const [baruItem] = await trx('order_items')
      .where({ id: idItem })
      .update(siap ? { waktu_siap: trx.fn.now(), siap_oleh: user.id ?? null } : { waktu_siap: null, siap_oleh: null })
      .returning('*');
    let pesanan = lama;
    const mulaiMasak = siap && lama.status === 'diterima';
    if (mulaiMasak) {
      [pesanan] = await trx('orders')
        .where({ id: idPesanan })
        .update({ status: 'dimasak', waktu_dimasak: trx.fn.now() })
        .returning('*');
    }
    return { pesanan, item: baruItem, mulaiMasak };
  });

  const meja = (await bacaNomorMejaKunjungan([pesanan.dining_session_id])).get(pesanan.dining_session_id) ?? [];
  if (mulaiMasak) emitTo(roomPesanan(pesanan.dining_session_id), 'pesanan:status', isiStatus(pesanan, meja));
  const isi = {
    order_id: pesanan.id,
    item_id: item.id,
    meja,
    status_pesanan: pesanan.status,
    nama_menu: item.nama_menu,
    nama_varian: item.nama_varian,
    jumlah: item.jumlah,
    siap: Boolean(item.waktu_siap),
    waktu_siap: item.waktu_siap,
    lama_siap_menit: lamaSiapMenit(pesanan.waktu_masuk_dapur, item.waktu_siap),
  };
  emitTo(roomPesanan(pesanan.dining_session_id), 'pesanan:item_siap', isi);
  return isi;
};

/**
 * Pemeriksaan bersama batal pesanan / batal per menu, di dalam transaksi setelah pesanan dikunci.
 * Tagihan sudah dibuat tetapi belum ada yang dibayar -> bagian `menunggu` dibatalkan (tagihan DIBUKA ULANG, sama
 * seperti pesanan tambahan; tamu atau kasir meminta tagihan lagi dan totalnya dihitung ulang). Sudah lunas atau
 * sebagian dibayar -> 409. Mengembalikan tagihan yang baru dibuka ulang (untuk kabarkanTagihanDibukaUlang), atau null.
 */
const periksaBolehBatal = async (trx, pesanan, user) => {
  if (pesanan.status === 'dibatalkan') throw HttpError.conflict('Pesanan sudah dibatalkan');
  if (!(BOLEH_BATAL[user.peran] ?? []).includes(pesanan.status)) {
    if (user.peran === 'pelanggan') throw HttpError.conflict(PESAN_SUDAH_DIMASAK);
    throw HttpError.forbidden();
  }
  if (!pesanan.dining_session_id) return null;

  const tagihan = await bacaTagihanKunjungan(trx, pesanan.dining_session_id, { kunci: true });
  if (!tagihan) return null;
  if (tagihan.status === 'lunas') throw HttpError.conflict('Tagihan sudah lunas, menu tidak bisa dihapus');
  if (tagihan.terkunci) throw HttpError.conflict('Sebagian tagihan sudah dibayar, menu tidak bisa dihapus. Silakan hubungi kasir');
  if (!tagihan.berlaku) return null; // sudah dibuka ulang sebelumnya

  await trx('payments').where({ bill_id: tagihan.id, status: 'menunggu' }).update({ status: 'dibatalkan' });
  return tagihan;
};

/**
 * PATCH /orders/:id/cancel: batalkan seluruh pesanan (tidak ikut tagihan). Stok menu yang belum dibatalkan kembali
 * (pesanan yang sudah masuk dapur), kecuali staf memilih `kembalikanStok: false` (mis. makanannya sudah tersentuh).
 */
export const batalkanPesanan = async (id, alasan, user, { kembalikanStok = true } = {}) => {
  const { pesanan, tagihanDibukaUlang, stok } = await db.transaction(async (trx) => {
    const lama = await trx('orders').where({ id }).forUpdate().first();
    if (!lama) throw HttpError.notFound('Pesanan tidak ditemukan');
    const tagihanDibukaUlang = await periksaBolehBatal(trx, lama, user);
    // Pre-order yang belum dikirim belum mengurangi stok, jadi tidak ada yang dikembalikan
    const stok =
      kembalikanStok && lama.status !== 'pre_order'
        ? await kembalikanStokBatal(trx, id, await trx('order_items').where({ order_id: id, dibatalkan: false }), user)
        : { menuBerubah: new Set() };
    const [baru] = await trx('orders')
      .where({ id })
      .update({
        status: 'dibatalkan',
        waktu_batal: trx.fn.now(),
        alasan_batal: alasan,
        dibatalkan_oleh: user.id,
        dibatalkan_peran: user.peran, // migration 012: peran saat membatalkan, untuk tanda di tagihan
      })
      .returning('*');
    return { pesanan: baru, tagihanDibukaUlang, stok };
  });
  await kabarkanStok(stok);

  const meja = (await bacaNomorMejaKunjungan([pesanan.dining_session_id])).get(pesanan.dining_session_id) ?? [];
  const isi = { ...isiStatus(pesanan, meja), alasan_batal: pesanan.alasan_batal };
  emitTo(roomPesanan(pesanan.dining_session_id), 'pesanan:status', isi);
  if (tagihanDibukaUlang) kabarkanTagihanDibukaUlang(tagihanDibukaUlang, pesanan.dining_session_id, meja);
  return isi;
};

/**
 * PATCH /orders/:id/items/:itemId/cancel: batal satu menu (mis. belut baru saja habis), menu lain tetap dimasak.
 * Semua menu dibatalkan -> pesanan otomatis `dibatalkan`. Waiters wajib memberi tahu pelanggan
 * (daftar "Perlu disampaikan"), jadi kabar dikirim ke waiters, dapur, dan HP pelanggan.
 */
export const batalkanItemPesanan = async (idPesanan, idItem, alasan, user, { kembalikanStok = true } = {}) => {
  const hasil = await db.transaction(async (trx) => {
    const pesanan = await trx('orders').where({ id: idPesanan }).forUpdate().first();
    if (!pesanan) throw HttpError.notFound('Pesanan tidak ditemukan');
    const item = await trx('order_items').where({ id: idItem, order_id: idPesanan }).forUpdate().first();
    if (!item) throw HttpError.notFound('Menu tidak ditemukan di pesanan ini');
    if (item.dibatalkan) throw HttpError.conflict('Menu ini sudah dibatalkan');
    // Revisi tim 7 Des: isi pre-order yang belum dikirim hanya diubah tamu sendiri (lewat HP saat mengirimnya)
    if (pesanan.status === 'pre_order' && user.peran !== 'pelanggan') {
      throw HttpError.conflict('Isi pre-order hanya bisa diubah tamu dari HP-nya');
    }
    const tagihanDibukaUlang = await periksaBolehBatal(trx, pesanan, user);

    const sekarang = trx.fn.now();
    const [itemBaru] = await trx('order_items')
      .where({ id: idItem })
      .update({
        dibatalkan: true,
        waktu_batal: sekarang,
        alasan_batal: alasan,
        dibatalkan_oleh: user.id,
        dibatalkan_peran: user.peran,
        // Pelanggan membatalkan sendiri: tidak perlu masuk daftar "Perlu disampaikan" waiters
        ...(user.peran === 'pelanggan' ? { waktu_disampaikan: sekarang } : {}),
      })
      .returning('*');
    // Stok kembali (keputusan tim 1 Des), kecuali staf memilih tidak; pre-order belum mengurangi stok
    const stok =
      kembalikanStok && pesanan.status !== 'pre_order'
        ? await kembalikanStokBatal(trx, idPesanan, [itemBaru], user)
        : { menuBerubah: new Set() };

    const sisa = await trx('order_items').where({ order_id: idPesanan, dibatalkan: false }).select('harga_satuan', 'jumlah');
    let pesananBaru = pesanan;
    if (sisa.length === 0) {
      [pesananBaru] = await trx('orders')
        .where({ id: idPesanan })
        .update({
          status: 'dibatalkan',
          waktu_batal: sekarang,
          alasan_batal: 'Semua menu dibatalkan',
          dibatalkan_oleh: user.id,
          dibatalkan_peran: user.peran,
        })
        .returning('*');
    }
    return {
      item: itemBaru,
      pesanan: pesananBaru,
      totalBaru: sisa.reduce((s, i) => s + i.harga_satuan * i.jumlah, 0),
      tagihanDibukaUlang,
      stok,
    };
  });

  const { item, pesanan, totalBaru, tagihanDibukaUlang, stok } = hasil;
  await kabarkanStok(stok);
  const meja = (await bacaNomorMejaKunjungan([pesanan.dining_session_id])).get(pesanan.dining_session_id) ?? [];
  const isi = {
    item: { id: item.id, nama_menu: item.nama_menu, nama_varian: item.nama_varian, jumlah: item.jumlah },
    order_id: pesanan.id,
    meja,
    alasan_batal: item.alasan_batal,
    total_baru: totalBaru,
    status_pesanan: pesanan.status,
  };
  emitTo(roomPesanan(pesanan.dining_session_id), 'pesanan:item_batal', isi);
  if (pesanan.status === 'dibatalkan') {
    emitTo(roomPesanan(pesanan.dining_session_id), 'pesanan:status', {
      ...isiStatus(pesanan, meja),
      alasan_batal: pesanan.alasan_batal,
    });
  }
  if (tagihanDibukaUlang) kabarkanTagihanDibukaUlang(tagihanDibukaUlang, pesanan.dining_session_id, meja);
  return isi;
};

/**
 * PATCH /public/sessions/:token/orders/:id/items/:itemId/cancel: pelanggan menghapus satu menu dari HP meja, hanya
 * selama pesanan masih `diterima` (belum dimasak). Kunjungan harus aktif dan pesanan harus milik kunjungan ini.
 * Peran dicatat `pelanggan` (dibatalkan_oleh kosong). Sudah dimasak -> 409 PESAN_SUDAH_DIMASAK.
 */
export const batalkanItemOlehPelanggan = async (token, idPesanan, idItem, alasan) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');
  const kunjungan = await db('dining_sessions').where({ token }).first('id', 'status');
  if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');
  if (kunjungan.status !== 'aktif') throw HttpError.conflict('Kunjungan sudah selesai');
  const milikSendiri = await db('orders').where({ id: idPesanan, dining_session_id: kunjungan.id }).first('id');
  if (!milikSendiri) throw HttpError.notFound('Pesanan tidak ditemukan');
  return batalkanItemPesanan(idPesanan, idItem, alasan, { id: null, peran: 'pelanggan' });
};

// ------------------------------------------------------------------ daftar pesanan staf (waiters, kasir, manager)

/**
 * GET /orders: dibagi per halaman. Isi seperti kartu dapur ditambah harga, total, dan nama staf pencatat.
 * Filter: status, dining_session_id, tanggal (WIB, dari waktu dibuat), sumber.
 * Urutan: status siap_saji = paling lama siap di atas (antrean antar waiters); selain itu terbaru di atas.
 * Pre-order membawa `antrean` (nomor, nama, status). Selama belum dikirim ke dapur, `meja` diambil dari kunjungan
 * antreannya, jadi waiters tahu tamu itu sudah duduk di mana.
 */
export const daftarPesananStaf = async ({ status, dining_session_id: idKunjungan, tanggal, sumber, page, limit }) => {
  const dasar = db('orders as o')
    .leftJoin('users as u', 'u.id', 'o.dicatat_oleh')
    .leftJoin('users as up', 'up.id', 'o.permintaan_oleh')
    .modify((q) => {
      if (status) q.where('o.status', status);
      if (idKunjungan) q.where('o.dining_session_id', idKunjungan);
      if (sumber) q.where('o.sumber', sumber);
      if (tanggal) q.whereRaw("(o.created_at AT TIME ZONE 'Asia/Jakarta')::date = ?", [tanggal]);
    });
  const [{ total }] = await dasar.clone().count('* as total');
  const pesanan = await dasar
    .clone()
    .modify((q) => {
      if (status === 'siap_saji') q.orderBy([{ column: 'o.waktu_siap' }, { column: 'o.id' }]);
      else q.orderBy('o.id', 'desc');
    })
    .limit(limit)
    .offset((page - 1) * limit)
    .select('o.*', 'u.nama as nama_pencatat', 'up.nama as nama_peminta');

  const idAntrean = [...new Set(pesanan.map((p) => p.queue_entry_id).filter(Boolean))];
  const [isi, antrean, kunjunganAntrean] = await Promise.all([
    pesanan.length
      ? db('order_items')
          .whereIn(
            'order_id',
            pesanan.map((p) => p.id),
          )
          .orderBy('id')
      : [],
    idAntrean.length ? db('queue_entries').whereIn('id', idAntrean).select('id', 'nomor', 'nama', 'status', 'jumlah_orang') : [],
    idAntrean.length
      ? db('dining_sessions').whereIn('queue_entry_id', idAntrean).where({ status: 'aktif' }).select('id', 'queue_entry_id')
      : [],
  ]);
  const antreanPerId = new Map(antrean.map((a) => [a.id, a]));
  const kunjunganPerAntrean = new Map(kunjunganAntrean.map((k) => [k.queue_entry_id, k.id]));
  const idKunjunganMeja = (p) => p.dining_session_id ?? kunjunganPerAntrean.get(p.queue_entry_id) ?? null;
  const meja = await bacaNomorMejaKunjungan([...new Set(pesanan.map(idKunjunganMeja).filter(Boolean))]);

  return {
    items: pesanan.map((p) => {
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
          waktu_siap: i.waktu_siap ?? null,
          lama_siap_menit: lamaSiapMenit(p.waktu_masuk_dapur, i.waktu_siap),
          ...(i.dibatalkan && { alasan_batal: i.alasan_batal, dibatalkan_peran: i.dibatalkan_peran }),
        }));
      const a = antreanPerId.get(p.queue_entry_id);
      return {
        id: p.id,
        dining_session_id: p.dining_session_id,
        meja: meja.get(idKunjunganMeja(p)) ?? [],
        ...(a && {
          antrean: { id: a.id, nomor: formatNomorAntrean(a.nomor), nama: a.nama, status: a.status, jumlah_orang: a.jumlah_orang },
        }),
        sumber: p.sumber,
        status: p.status,
        dicatat_oleh: p.nama_pencatat ?? null,
        catatan: p.catatan,
        waktu_masuk_dapur: p.waktu_masuk_dapur,
        waktu_siap: p.waktu_siap,
        waktu_disajikan: p.waktu_disajikan,
        ...(p.status === 'dibatalkan' && { alasan_batal: p.alasan_batal, dibatalkan_peran: p.dibatalkan_peran }),
        // Pre-order (revisi 7 Des): permintaan waiters yang menunggu jawaban tamu, dan cara tamu menyetujui
        ...(p.sumber === 'pre_order' && {
          permintaan: p.permintaan
            ? { aksi: p.permintaan, alasan: p.permintaan_alasan, nama_staf: p.nama_peminta ?? null, waktu: p.permintaan_waktu }
            : null,
          persetujuan: p.persetujuan,
        }),
        items,
        total: p.status === 'dibatalkan' ? 0 : items.filter((i) => !i.dibatalkan).reduce((s, i) => s + i.subtotal, 0),
      };
    }),
    meta: { page, limit, total },
  };
};

/**
 * GET /orders/cancelled-items?disampaikan=false: menu yang dibatalkan, untuk daftar "Perlu disampaikan" waiters.
 * Bawaan hanya yang belum disampaikan (waiters wajib datang ke meja), paling lama dibatalkan di atas.
 */
export const daftarItemBatal = async ({ disampaikan = false } = {}) => {
  const baris = await db('order_items as i')
    .join('orders as o', 'o.id', 'i.order_id')
    .leftJoin('users as u', 'u.id', 'i.dibatalkan_oleh')
    .where('i.dibatalkan', true)
    .modify((q) => {
      if (disampaikan) q.whereNotNull('i.waktu_disampaikan');
      else q.whereNull('i.waktu_disampaikan');
    })
    .orderBy([{ column: 'i.waktu_batal', order: disampaikan ? 'desc' : 'asc' }, { column: 'i.id' }])
    .limit(200)
    .select(
      'i.id',
      'i.order_id',
      'o.dining_session_id',
      'i.nama_menu',
      'i.nama_varian',
      'i.jumlah',
      'i.alasan_batal',
      'u.nama as dibatalkan_oleh',
      'i.waktu_batal',
      'i.waktu_disampaikan',
    );
  const meja = await bacaNomorMejaKunjungan([...new Set(baris.map((b) => b.dining_session_id).filter(Boolean))]);
  return {
    items: baris.map(({ dining_session_id: idKunjungan, waktu_disampaikan: waktuDisampaikan, ...b }) => ({
      ...b,
      meja: meja.get(idKunjungan) ?? [],
      ...(disampaikan && { waktu_disampaikan: waktuDisampaikan }),
    })),
  };
};

/** PATCH /orders/:id/items/:itemId/informed: waiters sudah memberi tahu meja, hilang dari daftar */
export const tandaiDisampaikan = async (idPesanan, idItem) => {
  const item = await db('order_items').where({ id: idItem, order_id: idPesanan }).first('id', 'dibatalkan', 'waktu_disampaikan');
  if (!item) throw HttpError.notFound('Menu tidak ditemukan di pesanan ini');
  if (!item.dibatalkan) throw HttpError.conflict('Menu ini tidak dibatalkan');

  // Bersyarat: dua waiters yang menekan bersamaan, hanya satu yang tercatat
  const [baru] = await db('order_items')
    .where({ id: idItem })
    .whereNull('waktu_disampaikan')
    .update({ waktu_disampaikan: db.fn.now() })
    .returning(['id', 'order_id', 'waktu_disampaikan']);
  if (!baru) throw HttpError.conflict('Pembatalan ini sudah disampaikan');
  return baru;
};
