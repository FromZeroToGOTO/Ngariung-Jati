/**
 * Tagihan dan pembayaran (tabel `bills` + `payments`, kontrak API kelompok H). SEMUA pembayaran SIMULASI.
 *
 * Aturan yang dijaga di sini:
 *   - Tagihan dibuat di AKHIR: semua pesanan sudah `disajikan`/`dibatalkan`, dan ada yang harus dibayar.
 *     Subtotal = menu yang tidak dibatalkan dari pesanan yang tidak dibatalkan. Pajak = subtotal x
 *     `tagihan.pajak_persen` (pengaturan, bawaan 10), dibulatkan ke rupiah terdekat. Total = subtotal + pajak.
 *     Tarif dicatat di tagihan; tagihan yang dihitung ulang (atur ulang / diminta lagi) memakai tarif terbaru.
 *   - Kunjungan dikunci (FOR UPDATE) selama membuat tagihan, sama seperti saat memesan, jadi pesanan baru
 *     tidak bisa menyelinap. Pesanan tambahan setelah tagihan dibuat: selama belum ada yang dibayar, tagihan
 *     dibuka ulang (bagian menunggu dibatalkan) lalu diminta lagi dengan nomor yang sama (aturan-tagihan.js).
 *   - Cara bagi: tidak_dibagi (1 bagian), bagi_rata (2-30, sisa rupiah ke bagian pertama, tidak boleh ada
 *     bagian Rp0), per_item (2-30 orang, semua porsi terbagi habis, satu porsi tidak dipecah; setiap orang membayar
 *     menunya + pajak menunya, sisa pembulatan pajak ke orang pertama).
 *     Jumlah semua bagian aktif selalu = total.
 *   - Kirim ulang = atur ulang pembagian, hanya selama belum ada bagian yang dibayar: bagian lama jadi
 *     `dibatalkan` (riwayat tetap ada), bagian baru mulai dari 1 lagi, nomor tagihan tetap.
 *   - Bayar: tagihan dikunci dulu, lalu bagiannya. Semua bagian aktif berhasil -> `lunas` di transaksi yang sama.
 *   - Nomor tagihan INV-YYYYMMDD-NNNN (tanggal WIB) dibuat dengan advisory lock: tidak kembar walau bersamaan.
 *   - Kabar real-time setelah transaksi: tagihan:diminta (kasir, waiters), tagihan:berubah (kasir, HP meja).
 */
import crypto from 'node:crypto';
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, roomKunjungan, ROOM_STAF } from '../realtime/socket.js';
import { bacaTagihanKunjungan } from './aturan-tagihan.js';
import { bacaNomorMejaKunjungan } from './kunjungan.service.js';
import { tokenSah } from './pesanan.service.js';
import { adaPreOrderMenunggu } from './pre-order-antrean.js';
import { bacaPengaturan } from './settings.service.js';

const STATUS_BELUM_SAJI = ['diterima', 'dimasak', 'siap_saji'];
const HURUF_KODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa huruf yang mirip angka (O/0, I/1)

const namaMenu = (i) => (i.nama_varian === 'Reguler' ? i.nama_menu : `${i.nama_menu} (${i.nama_varian})`);

const buatKodeReferensi = () =>
  `SIM-QR-${Array.from({ length: 6 }, () => HURUF_KODE[crypto.randomInt(HURUF_KODE.length)]).join('')}`;

/** Menu yang ditagih: tidak dibatalkan, dari pesanan yang tidak dibatalkan */
const bacaItemTertagih = (koneksi, idKunjungan) =>
  koneksi('order_items as i')
    .join('orders as o', 'o.id', 'i.order_id')
    .where('o.dining_session_id', idKunjungan)
    .whereNot('o.status', 'dibatalkan')
    .where('i.dibatalkan', false)
    .orderBy('i.id')
    .select('i.id', 'i.nama_menu', 'i.nama_varian', 'i.harga_satuan', 'i.jumlah');

/**
 * Menu yang dihapus (tidak ditagih) per kunjungan, untuk tanda di tagihan (1 Des): menu yang dibatalkan satu per satu
 * dan menu dari pesanan yang dibatalkan seluruhnya. Map idKunjungan -> [{ nama_menu, nama_varian, jumlah, subtotal,
 * alasan_batal, dibatalkan_peran, waktu_batal }], urut waktu batal.
 */
const bacaMenuDihapus = async (koneksi, idKunjungan) => {
  const hasil = new Map(idKunjungan.map((id) => [id, []]));
  if (idKunjungan.length === 0) return hasil;
  const baris = await koneksi('order_items as i')
    .join('orders as o', 'o.id', 'i.order_id')
    .whereIn('o.dining_session_id', idKunjungan)
    .where((q) => q.where('i.dibatalkan', true).orWhere('o.status', 'dibatalkan'))
    .select(
      'o.dining_session_id',
      'i.id',
      'i.nama_menu',
      'i.nama_varian',
      'i.jumlah',
      'i.harga_satuan',
      koneksi.raw('CASE WHEN i.dibatalkan THEN i.alasan_batal ELSE o.alasan_batal END AS alasan_batal'),
      koneksi.raw('CASE WHEN i.dibatalkan THEN i.dibatalkan_peran ELSE o.dibatalkan_peran END AS dibatalkan_peran'),
      koneksi.raw('CASE WHEN i.dibatalkan THEN i.waktu_batal ELSE o.waktu_batal END AS waktu_batal'),
    )
    // waktu_batal = alias kolom di atas (Postgres membolehkan alias di ORDER BY)
    .orderByRaw('waktu_batal ASC, i.id ASC');
  for (const b of baris) {
    hasil.get(b.dining_session_id).push({
      nama_menu: b.nama_menu,
      nama_varian: b.nama_varian,
      jumlah: b.jumlah,
      subtotal: b.harga_satuan * b.jumlah,
      alasan_batal: b.alasan_batal,
      dibatalkan_peran: b.dibatalkan_peran,
      waktu_batal: b.waktu_batal,
    });
  }
  return hasil;
};

const tidakValid = (errors) => HttpError.badRequest('Input tidak valid', errors);

export const KUNCI_PAJAK = 'tagihan.pajak_persen';

/** Pajak rupiah dari subtotal, dibulatkan ke rupiah terdekat */
export const hitungPajak = (subtotal, persen) => Math.round((subtotal * persen) / 100);

/**
 * Bagian pembayaran dari cara bagi yang dipilih. Mengembalikan [{ nama_pembayar, jumlah, rincian }]; `jumlah` sudah
 * termasuk pajak (`pajakPersen`). Jumlah semua bagian = subtotal + hitungPajak(subtotal).
 * Melempar 400 kalau pembagian tidak sah (bagian Rp0, porsi belum/berlebih dibagi, menu bukan milik tagihan).
 */
export const hitungBagian = ({ metode_split: metode, jumlah_bagian: jumlahBagian, bagian }, items, pajakPersen = 0) => {
  const subtotal = items.reduce((s, i) => s + i.harga_satuan * i.jumlah, 0);
  const pajak = hitungPajak(subtotal, pajakPersen);
  const total = subtotal + pajak;

  if (metode === 'tidak_dibagi') return [{ nama_pembayar: null, jumlah: total, rincian: null }];

  if (metode === 'bagi_rata') {
    if (total < jumlahBagian) {
      throw tidakValid([{ field: 'jumlah_bagian', message: `Total Rp${total} terlalu kecil untuk dibagi ${jumlahBagian}` }]);
    }
    const dasar = Math.floor(total / jumlahBagian);
    const sisa = total - dasar * jumlahBagian;
    return Array.from({ length: jumlahBagian }, (_, i) => ({
      nama_pembayar: null,
      jumlah: i === 0 ? dasar + sisa : dasar, // sisa rupiah masuk bagian pertama
      rincian: null,
    }));
  }

  // per_item: setiap porsi harus dibagi habis ke tepat satu orang
  const perId = new Map(items.map((i) => [i.id, i]));
  const asing = [];
  const dibagi = new Map();
  bagian.forEach((b, x) =>
    b.items.forEach((it, y) => {
      if (!perId.has(it.order_item_id)) {
        asing.push({ field: `bagian[${x}].items[${y}].order_item_id`, message: 'Menu ini tidak ada di tagihan' });
      } else {
        dibagi.set(it.order_item_id, (dibagi.get(it.order_item_id) ?? 0) + it.jumlah);
      }
    }),
  );
  if (asing.length > 0) throw tidakValid(asing);

  const salah = [];
  for (const i of items) {
    const n = dibagi.get(i.id) ?? 0;
    if (n < i.jumlah) salah.push({ field: 'bagian', message: `${namaMenu(i)}: ${i.jumlah - n} porsi belum dibagi` });
    if (n > i.jumlah) salah.push({ field: 'bagian', message: `${namaMenu(i)}: dibagi ${n} porsi, padahal dipesan ${i.jumlah}` });
  }
  if (salah.length > 0) throw tidakValid(salah);

  const hasil = bagian.map((b) => {
    const perItem = new Map();
    for (const it of b.items) perItem.set(it.order_item_id, (perItem.get(it.order_item_id) ?? 0) + it.jumlah);
    const rincian = [...perItem].map(([idItem, jumlah]) => {
      const i = perId.get(idItem);
      return {
        order_item_id: i.id,
        nama_menu: i.nama_menu,
        nama_varian: i.nama_varian,
        harga_satuan: i.harga_satuan,
        jumlah,
        subtotal: i.harga_satuan * jumlah,
      };
    });
    const sub = rincian.reduce((s, r) => s + r.subtotal, 0);
    // Pajak menu orang ini dibulatkan ke bawah; sisa pembulatan ditambahkan ke orang pertama di bawah
    return { nama_pembayar: b.nama_pembayar?.trim() || null, jumlah: sub + Math.floor((sub * pajakPersen) / 100), rincian };
  });
  hasil[0].jumlah += total - hasil.reduce((s, b) => s + b.jumlah, 0);
  return hasil;
};

const bentukBagian = (p, nomor) => ({
  id: p.id,
  bagian_ke: p.bagian_ke,
  nama_pembayar: p.nama_pembayar,
  jumlah: p.jumlah,
  status: p.status,
  metode: p.metode,
  lokasi: p.lokasi,
  waktu_bayar: p.waktu_bayar,
  // Kapan tamu menekan "Saya sudah bayar" (QRIS statis), menunggu konfirmasi kasir
  waktu_klaim: p.waktu_klaim ?? null,
  kode_referensi: p.kode_referensi,
  // Lama: QR palsu. Sekarang HP meja menampilkan gambar QRIS statis warung; tetap dikirim untuk kompatibilitas
  qr_string: `SIMULASI|${nomor}|${p.kode_referensi}|${p.jumlah}`,
  // per_item: pajak bagian ini = jumlah - harga menunya
  ...(p.rincian && { rincian: p.rincian, pajak: p.jumlah - p.rincian.reduce((s, r) => s + r.subtotal, 0) }),
});

/** Bentuk satu tagihan (jawaban 201 kontrak). `pembayaran` = bagian aktif saja (bukan `dibatalkan`) */
const bentukTagihan = (tagihan, pembayaran, meja) => {
  const terbayar = pembayaran.filter((p) => p.status === 'berhasil').reduce((s, p) => s + p.jumlah, 0);
  return {
    id: tagihan.id,
    nomor: tagihan.nomor,
    meja,
    subtotal: tagihan.subtotal,
    pajak_persen: tagihan.pajak_persen,
    pajak: tagihan.pajak,
    total: tagihan.total,
    metode_split: tagihan.metode_split,
    jumlah_bagian: tagihan.jumlah_bagian,
    status: tagihan.status,
    terbayar,
    sisa: tagihan.total - terbayar,
    simulasi: true,
    waktu_dibuat: tagihan.waktu_dibuat,
    waktu_lunas: tagihan.waktu_lunas,
    bagian: [...pembayaran].sort((a, b) => a.bagian_ke - b.bagian_ke).map((p) => bentukBagian(p, tagihan.nomor)),
  };
};

const bacaPembayaranAktif = (koneksi, idTagihan) =>
  koneksi('payments').where({ bill_id: idTagihan }).whereNot('status', 'dibatalkan').orderBy('bagian_ke');

/** Nomor meja satu kunjungan, juga benar untuk kunjungan yang sudah selesai */
const nomorMeja = async (idKunjungan, koneksi = db) =>
  (await bacaNomorMejaKunjungan([idKunjungan], koneksi)).get(idKunjungan) ?? [];

/** Isi event tagihan:berubah (kontrak "Daftar event") */
const isiPerubahan = (t) => ({
  nomor: t.nomor,
  meja: t.meja,
  status: t.status,
  terbayar: t.terbayar,
  sisa: t.sisa,
  bagian: t.bagian.map(({ id, status }) => ({ id, status })),
});

/**
 * POST /public/sessions/:token/bill (token) dan POST /sessions/:id/bill (idKunjungan).
 * Mengembalikan { tagihan, baru }: baru = tagihan DIMINTA (pertama kali, atau lagi setelah dibuka ulang karena
 * pesanan tambahan); false = pembagian diatur ulang.
 */
export const buatTagihan = async ({ token, idKunjungan }, data) => {
  if (token !== undefined && !tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');

  const hasil = await db.transaction(async (trx) => {
    const kunjungan = await trx('dining_sessions')
      .where(token !== undefined ? { token } : { id: idKunjungan })
      .forUpdate()
      .first();
    if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');

    const lama = await bacaTagihanKunjungan(trx, kunjungan.id, { kunci: true });
    if (lama?.status === 'lunas') throw HttpError.conflict('Tagihan sudah lunas');
    if (lama?.terkunci) throw HttpError.conflict('Sebagian tagihan sudah dibayar, pembagian tidak bisa diubah');
    // Belum ada tagihan, atau tagihannya dibuka ulang karena pesanan tambahan (tanpa bagian aktif): ini permintaan
    // tagihan, bukan atur ulang pembagian. Nomor tagihan yang dibuka ulang tetap dipakai
    const diminta = !lama?.berlaku;

    const belumSaji = await trx('orders')
      .where({ dining_session_id: kunjungan.id })
      .whereIn('status', STATUS_BELUM_SAJI)
      .first('id');
    if (belumSaji) throw HttpError.conflict('Masih ada pesanan yang belum disajikan');
    // Pre-order dari waiting list menempel ke antrean sampai dikirim ke dapur, jadi diperiksa terpisah
    if (await adaPreOrderMenunggu(kunjungan.queue_entry_id, trx)) {
      throw HttpError.conflict('Masih ada pre-order yang belum dikirim ke dapur');
    }

    const items = await bacaItemTertagih(trx, kunjungan.id);
    if (items.length === 0) throw HttpError.conflict('Belum ada pesanan untuk ditagih');
    // Tarif terbaru dari pengaturan; tidak ada barisnya = tanpa pajak
    const pajakPersen = (await bacaPengaturan(trx))[KUNCI_PAJAK] ?? 0;
    const subtotal = items.reduce((s, i) => s + i.harga_satuan * i.jumlah, 0);
    const pajak = hitungPajak(subtotal, pajakPersen);
    const total = subtotal + pajak;
    const bagian = hitungBagian(data, items, pajakPersen);

    let tagihan;
    if (lama) {
      await trx('payments').where({ bill_id: lama.id }).whereNot('status', 'dibatalkan').update({ status: 'dibatalkan' });
      [tagihan] = await trx('bills')
        .where({ id: lama.id })
        .update({ total, pajak, pajak_persen: pajakPersen, metode_split: data.metode_split, jumlah_bagian: bagian.length })
        .returning('*');
    } else {
      await trx.raw("SELECT pg_advisory_xact_lock(hashtext('bills.nomor'))");
      const { rows } = await trx.raw("SELECT to_char((now() AT TIME ZONE 'Asia/Jakarta')::date, 'YYYYMMDD') AS tanggal");
      const awalan = `INV-${rows[0].tanggal}-`;
      const { urut } = await trx('bills')
        .where('nomor', 'like', `${awalan}%`)
        .first(trx.raw('coalesce(max(substring(nomor from 14)::int), 0) + 1 AS urut'));
      [tagihan] = await trx('bills')
        .insert({
          dining_session_id: kunjungan.id,
          nomor: `${awalan}${String(urut).padStart(4, '0')}`,
          total,
          pajak,
          pajak_persen: pajakPersen,
          metode_split: data.metode_split,
          jumlah_bagian: bagian.length,
        })
        .returning('*');
    }

    const pembayaran = await trx('payments')
      .insert(
        bagian.map((b, i) => ({
          bill_id: tagihan.id,
          bagian_ke: i + 1,
          nama_pembayar: b.nama_pembayar,
          jumlah: b.jumlah,
          rincian: b.rincian ? JSON.stringify(b.rincian) : null,
          kode_referensi: buatKodeReferensi(),
        })),
      )
      .returning('*');

    return { kunjungan, tagihan, pembayaran, diminta };
  });

  const meja = await nomorMeja(hasil.kunjungan.id);
  const tagihan = bentukTagihan(hasil.tagihan, hasil.pembayaran, meja);
  // "Minta tagihan" dikabarkan saat tagihan diminta (pertama kali, atau lagi setelah dibuka ulang). Atur ulang cara
  // bagi cukup lewat tagihan:berubah di bawah, supaya kasir dan waiters tidak mendapat notifikasi berulang-ulang
  if (hasil.diminta) {
    emitTo([ROOM_STAF.kasir, ROOM_STAF.waiters], 'tagihan:diminta', {
      nomor: tagihan.nomor,
      meja,
      total: tagihan.total,
      metode_split: tagihan.metode_split,
    });
  }
  emitTo([ROOM_STAF.kasir, roomKunjungan(hasil.kunjungan.id)], 'tagihan:berubah', isiPerubahan(tagihan));
  return { tagihan, baru: hasil.diminta };
};

/** GET /public/sessions/:token/bill: tagihan + rincian menu seperti struk (menu sama digabung) */
export const lihatTagihanPublik = async (token) => {
  if (!tokenSah(token)) throw HttpError.notFound('Kunjungan tidak ditemukan');
  const kunjungan = await db('dining_sessions').where({ token }).first('id', 'table_id');
  if (!kunjungan) throw HttpError.notFound('Kunjungan tidak ditemukan');
  const tagihan = await db('bills').where({ dining_session_id: kunjungan.id }).first();
  if (!tagihan) throw HttpError.notFound('Tagihan belum dibuat');

  const [pembayaran, items, meja, dihapus] = await Promise.all([
    bacaPembayaranAktif(db, tagihan.id),
    bacaItemTertagih(db, kunjungan.id),
    nomorMeja(kunjungan.id),
    bacaMenuDihapus(db, [kunjungan.id]),
  ]);
  // Dibuka ulang karena pesanan tambahan: belum ada yang bisa dibayar sampai tagihan diminta lagi
  if (tagihan.status !== 'lunas' && pembayaran.length === 0) throw HttpError.notFound('Tagihan belum dibuat');

  const struk = new Map();
  for (const i of items) {
    const kunci = `${i.nama_menu}|${i.nama_varian}|${i.harga_satuan}`;
    const ada = struk.get(kunci) ?? { nama_menu: i.nama_menu, nama_varian: i.nama_varian, harga_satuan: i.harga_satuan, jumlah: 0 };
    ada.jumlah += i.jumlah;
    struk.set(kunci, ada);
  }
  return {
    ...bentukTagihan(tagihan, pembayaran, meja),
    rincian: [...struk.values()].map((r) => ({ ...r, subtotal: r.harga_satuan * r.jumlah })),
    menu_dihapus: dihapus.get(kunjungan.id),
  };
};

/**
 * Bayar satu bagian. Pelanggan (token, QRIS simulasi di meja) atau kasir (user, tunai/QRIS di kasir).
 * Mengembalikan { pembayaran, tagihan, kembalian? }.
 */
export const bayarBagian = async ({ idPembayaran, token, metode, lokasi, user = null, uangDiterima }) => {
  const hasil = await db.transaction(async (trx) => {
    const awal = await trx('payments').where({ id: idPembayaran }).first('bill_id');
    if (!awal) throw HttpError.notFound('Pembayaran tidak ditemukan');

    // Kunci tagihan dulu, baru bagiannya: pembayaran bersamaan untuk tagihan yang sama diproses satu per satu
    const tagihan = await trx('bills').where({ id: awal.bill_id }).forUpdate().first();
    if (token !== undefined) {
      // Alamat memakai token kunjungan: id pembayaran (angka berurutan) milik meja lain tidak bisa dipakai
      const kunjungan = tokenSah(token) ? await trx('dining_sessions').where({ token }).first('id') : null;
      if (!kunjungan || kunjungan.id !== tagihan.dining_session_id) throw HttpError.notFound('Pembayaran tidak ditemukan');
    }
    const bagian = await trx('payments').where({ id: idPembayaran }).forUpdate().first();
    if (bagian.status === 'dibatalkan') throw HttpError.notFound('Pembayaran tidak ditemukan');
    if (bagian.status === 'berhasil') throw HttpError.conflict('Bagian ini sudah dibayar');
    // Tamu sudah menekan "Saya sudah bayar" (QRIS statis): kasir mengonfirmasi uang masuk, tetap tercatat QRIS di meja
    if (bagian.status === 'menunggu_konfirmasi') {
      metode = bagian.metode;
      lokasi = bagian.lokasi;
    }
    if (metode === 'tunai_kasir' && uangDiterima !== undefined && uangDiterima < bagian.jumlah) {
      throw HttpError.badRequest('Uang diterima kurang dari tagihan', [
        { field: 'uang_diterima', message: `Kurang Rp${bagian.jumlah - uangDiterima}` },
      ]);
    }

    const [dibayar] = await trx('payments')
      .where({ id: idPembayaran })
      .update({ status: 'berhasil', metode, lokasi, waktu_bayar: trx.fn.now(), diterima_oleh: user?.id ?? null })
      .returning('*');

    let tagihanBaru = tagihan;
    const masihMenunggu = await trx('payments')
      .where({ bill_id: tagihan.id })
      .whereIn('status', ['menunggu', 'menunggu_konfirmasi'])
      .first('id');
    if (!masihMenunggu) {
      [tagihanBaru] = await trx('bills').where({ id: tagihan.id }).update({ status: 'lunas', waktu_lunas: trx.fn.now() }).returning('*');
    }
    const pembayaran = await bacaPembayaranAktif(trx, tagihan.id);
    const kunjungan = await trx('dining_sessions').where({ id: tagihan.dining_session_id }).first('id', 'table_id');
    return { dibayar, tagihan: tagihanBaru, pembayaran, kunjungan };
  });

  const meja = await nomorMeja(hasil.kunjungan.id);
  const tagihan = bentukTagihan(hasil.tagihan, hasil.pembayaran, meja);
  emitTo([ROOM_STAF.kasir, roomKunjungan(hasil.kunjungan.id)], 'tagihan:berubah', isiPerubahan(tagihan));

  const { dibayar } = hasil;
  return {
    pembayaran: {
      id: dibayar.id,
      bagian_ke: dibayar.bagian_ke,
      jumlah: dibayar.jumlah,
      status: dibayar.status,
      metode: dibayar.metode,
      lokasi: dibayar.lokasi,
      waktu_bayar: dibayar.waktu_bayar,
    },
    tagihan: { nomor: tagihan.nomor, status: tagihan.status, terbayar: tagihan.terbayar, sisa: tagihan.sisa },
    ...(metode === 'tunai_kasir' && uangDiterima !== undefined && { kembalian: uangDiterima - dibayar.jumlah }),
  };
};

/**
 * Ubah status satu bagian di bawah kunci tagihan, lalu kabari kasir dan HP meja.
 * `ubah(bagian)` memeriksa status lalu mengembalikan kolom yang diubah.
 */
const ubahBagian = async ({ idPembayaran, token, ubah }) => {
  const hasil = await db.transaction(async (trx) => {
    const awal = await trx('payments').where({ id: idPembayaran }).first('bill_id');
    if (!awal) throw HttpError.notFound('Pembayaran tidak ditemukan');
    const tagihan = await trx('bills').where({ id: awal.bill_id }).forUpdate().first();
    if (token !== undefined) {
      const kunjungan = tokenSah(token) ? await trx('dining_sessions').where({ token }).first('id') : null;
      if (!kunjungan || kunjungan.id !== tagihan.dining_session_id) throw HttpError.notFound('Pembayaran tidak ditemukan');
    }
    const bagian = await trx('payments').where({ id: idPembayaran }).forUpdate().first();
    if (bagian.status === 'dibatalkan') throw HttpError.notFound('Pembayaran tidak ditemukan');
    const [baru] = await trx('payments').where({ id: idPembayaran }).update(ubah(bagian, trx)).returning('*');
    const pembayaran = await bacaPembayaranAktif(trx, tagihan.id);
    return { baru, tagihan, pembayaran, idKunjungan: tagihan.dining_session_id };
  });
  const meja = await nomorMeja(hasil.idKunjungan);
  const tagihan = bentukTagihan(hasil.tagihan, hasil.pembayaran, meja);
  emitTo([ROOM_STAF.kasir, roomKunjungan(hasil.idKunjungan)], 'tagihan:berubah', isiPerubahan(tagihan));
  return { pembayaran: bentukBagian(hasil.baru, tagihan.nomor), tagihan };
};

/**
 * POST /public/sessions/:token/payments/:id/confirm: tamu menekan "Saya sudah bayar" setelah scan QRIS statis.
 * Belum lunas: bagian jadi `menunggu_konfirmasi` sampai kasir mengonfirmasi (PATCH /payments/:id/pay).
 * Menekan lagi saat masih menunggu konfirmasi = tidak berubah (200).
 */
export const klaimBayarMeja = ({ idPembayaran, token }) =>
  ubahBagian({
    idPembayaran,
    token,
    ubah: (bagian, trx) => {
      if (bagian.status === 'berhasil') throw HttpError.conflict('Bagian ini sudah dibayar');
      if (bagian.status === 'menunggu_konfirmasi') return { status: bagian.status };
      return { status: 'menunggu_konfirmasi', metode: 'qris_simulasi', lokasi: 'meja', waktu_klaim: trx.fn.now() };
    },
  });

/**
 * PATCH /payments/:id/reject (kasir, manager): uang QRIS tidak ditemukan. Bagian kembali `menunggu`,
 * tamu bisa membayar lagi (QRIS atau di kasir).
 */
export const tolakKlaim = ({ idPembayaran }) =>
  ubahBagian({
    idPembayaran,
    ubah: (bagian) => {
      if (bagian.status !== 'menunggu_konfirmasi') throw HttpError.conflict('Bagian ini tidak sedang menunggu konfirmasi');
      return { status: 'menunggu', metode: null, lokasi: null, waktu_klaim: null };
    },
  });

/**
 * GET /bills (kasir, manager): dibagi per halaman. status: belum_lunas (bawaan) / lunas / semua.
 * Belum lunas = paling lama dibuat di atas (antrean kasir); selain itu terbaru di atas.
 * Setiap item membawa bagian aktifnya supaya kasir bisa langsung menerima pembayaran.
 */
export const daftarTagihan = async ({ status = 'belum_lunas', tanggal, page, limit }) => {
  const dasar = db('bills as b')
    .join('dining_sessions as k', 'k.id', 'b.dining_session_id')
    .modify((q) => {
      if (status !== 'semua') q.where('b.status', status);
      // Tagihan yang dibuka ulang (tanpa bagian aktif) belum bisa dibayar: mejanya tampil sebagai kunjungan yang
      // belum ditagih (GET /sessions/active), bukan di antrean kasir
      if (status === 'belum_lunas') {
        q.whereExists(db('payments as p').select(db.raw('1')).whereRaw('p.bill_id = b.id').whereNot('p.status', 'dibatalkan'));
      }
      if (tanggal) q.whereRaw("(b.waktu_dibuat AT TIME ZONE 'Asia/Jakarta')::date = ?", [tanggal]);
    });
  const [{ total }] = await dasar.clone().count('* as total');
  const baris = await dasar
    .clone()
    .orderBy([{ column: 'b.waktu_dibuat', order: status === 'belum_lunas' ? 'asc' : 'desc' }, { column: 'b.id' }])
    .limit(limit)
    .offset((page - 1) * limit)
    .select('b.*', 'k.table_id');

  const idTagihan = baris.map((b) => b.id);
  const idKunjungan = [...new Set(baris.map((b) => b.dining_session_id))];
  const [pembayaran, meja, dihapus] = await Promise.all([
    idTagihan.length ? db('payments').whereIn('bill_id', idTagihan).whereNot('status', 'dibatalkan') : [],
    bacaNomorMejaKunjungan(idKunjungan),
    bacaMenuDihapus(db, idKunjungan),
  ]);
  return {
    // dining_session_id (khusus staf): kasir bisa mengatur ulang pembagian dan menyelesaikan kunjungan dari kartu tagihan
    items: baris.map((b) => ({
      ...bentukTagihan(
        b,
        pembayaran.filter((p) => p.bill_id === b.id),
        meja.get(b.dining_session_id) ?? [],
      ),
      dining_session_id: b.dining_session_id,
      // Menu yang dihapus (tidak ditagih) beserta siapa yang menghapus, untuk tanda di kartu tagihan kasir
      menu_dihapus: dihapus.get(b.dining_session_id) ?? [],
    })),
    meta: { page, limit, total },
  };
};
