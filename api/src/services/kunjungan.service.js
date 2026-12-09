/**
 * Mendudukkan pelanggan (POST /sessions, kontrak API kelompok B).
 *
 * Dalam SATU transaksi: kunci & cek semua meja `kosong` dan aktif -> buat kunjungan (token acak, PIN 4 angka,
 * waktu_duduk) -> meja jadi `terisi` (meja tambahan diberi `gabung_dengan` ke meja utama) -> antrean jadi
 * `duduk` (atau `hadir_sebagian` kalau orangnya kurang dari yang didaftarkan) -> booking jadi `hadir`.
 * Kabar real-time dikirim setelah transaksi selesai.
 *
 * PIN kunjungan (K3, 30 Nov): disampaikan penerima tamu ke tamu. HP yang scan QR meja harus memasukkan PIN ini
 * untuk mendapat token kunjungan (pesanan.service.js). PIN hanya dikirim ke staf, tidak pernah ke jalur publik.
 *
 * Unique index "satu meja satu kunjungan aktif" di database menjadi pengaman terakhir kalau dua penerima
 * tamu menekan bersamaan.
 */
import crypto from 'node:crypto';
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, roomKunjungan, ROOM_STAF } from '../realtime/socket.js';
import { buatToken, kabarkanPerubahanAntrean } from './antrean.service.js';
import { alasanTolakKedatangan, pengaturanBooking } from './aturan-booking.js';
import { bentukMeja, kabarkanMeja, kueriMeja } from './meja.service.js';
import { batalkanPreOrderMenunggu, ringkasPreOrderMenunggu } from './pre-order-antrean.js';
import { bacaPengaturan } from './settings.service.js';
import { kueriPanggilanTerbuka } from './panggilan-terbuka.js';

const TIDAK_BISA_DIDUDUKKAN = 'Antrean ini tidak bisa didudukkan';

/** PIN kunjungan: 4 angka acak (0000-9999) dari generator acak kriptografis */
export const buatPin = () => String(crypto.randomInt(0, 10_000)).padStart(4, '0');

/**
 * data: { table_ids (1-4, meja pertama = meja utama), jumlah_orang, queue_entry_id?, booking_id? }
 * Mengembalikan { hasil, kabar }.
 */
export const dudukkanPelanggan = async (data, idStaf) => {
  const idMeja = data.table_ids;

  let hasilTransaksi;
  try {
    hasilTransaksi = await db.transaction(async (trx) => {
      // Kunci baris meja dengan urutan id yang sama selalu, supaya tidak saling menunggu (deadlock)
      const meja = await trx('tables').whereIn('id', idMeja).orderBy('id').forUpdate();
      if (meja.length !== idMeja.length) throw HttpError.notFound('Meja tidak ditemukan');
      const urutMeja = idMeja.map((id) => meja.find((m) => m.id === id));

      for (const m of urutMeja) {
        if (!m.aktif) throw HttpError.conflict(`Meja ${m.nomor} sedang tidak dipakai`);
        if (m.status !== 'kosong') throw HttpError.conflict(`Meja ${m.nomor} sedang dipakai`);
      }
      if (new Set(urutMeja.map((m) => m.area)).size > 1) {
        throw HttpError.conflict('Meja yang digabung harus di area yang sama');
      }

      let antrean = null;
      if (data.queue_entry_id) {
        antrean = await trx('queue_entries').where({ id: data.queue_entry_id }).forUpdate().first();
        if (!antrean) throw HttpError.notFound('Antrean tidak ditemukan');
        if (antrean.status !== 'dipanggil') throw HttpError.conflict(TIDAK_BISA_DIDUDUKKAN);
      }

      let booking = null;
      if (data.booking_id) {
        booking = await trx('bookings').where({ id: data.booking_id }).forUpdate().first();
        if (!booking) throw HttpError.notFound('Booking tidak ditemukan');
        if (booking.status === 'batal_otomatis') {
          throw HttpError.conflict('Booking sudah dibatalkan otomatis karena terlambat');
        }
        if (booking.status !== 'aktif') throw HttpError.conflict('Booking ini sudah tidak aktif');
        // Lewat toleransi telat, atau booking untuk hari lain
        const atur = pengaturanBooking(await bacaPengaturan(trx));
        const tolak = alasanTolakKedatangan({ booking, sekarang: new Date(), atur });
        if (tolak) throw HttpError.conflict(tolak);
      }

      const [mejaUtama, ...mejaTambahan] = urutMeja;
      const [kunjungan] = await trx('dining_sessions')
        .insert({
          table_id: mejaUtama.id,
          queue_entry_id: antrean?.id ?? null,
          booking_id: booking?.id ?? null,
          jumlah_orang: data.jumlah_orang,
          token: buatToken(),
          pin: buatPin(),
          didudukkan_oleh: idStaf,
        })
        .returning('*');

      await trx('tables').where({ id: mejaUtama.id }).update({ status: 'terisi' });
      if (mejaTambahan.length > 0) {
        await trx('tables')
          .whereIn(
            'id',
            mejaTambahan.map((m) => m.id),
          )
          .update({ status: 'terisi', gabung_dengan: mejaUtama.id });
      }

      if (antrean) {
        const sebagian = data.jumlah_orang < antrean.jumlah_orang;
        [antrean] = await trx('queue_entries')
          .where({ id: antrean.id })
          .update({
            status: sebagian ? 'hadir_sebagian' : 'duduk',
            jumlah_hadir: sebagian ? data.jumlah_orang : null,
            waktu_duduk: trx.fn.now(),
          })
          .returning('*');
      }
      if (booking) {
        [booking] = await trx('bookings')
          .where({ id: booking.id })
          .update({ status: 'hadir', waktu_hadir: trx.fn.now() })
          .returning('*');
      }

      const mejaBaru = await kueriMeja(trx).whereIn('t.id', idMeja);
      // Pre-order dari waiting list yang menunggu dikirim ke dapur (POST /orders/:id/confirm)
      const preOrder = antrean ? ((await ringkasPreOrderMenunggu([antrean.id], trx)).get(antrean.id) ?? null) : null;
      return { kunjungan, urutMeja, mejaBaru, antrean, booking, preOrder };
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'dining_sessions_table_aktif_unique') {
      throw HttpError.conflict('Meja sedang dipakai');
    }
    throw err;
  }

  const { kunjungan, urutMeja, mejaBaru, antrean, booking, preOrder } = hasilTransaksi;
  const daftarMeja = urutMeja.map((m) => ({ id: m.id, nomor: m.nomor }));

  // Kabar real-time setelah transaksi selesai (kontrak "Tiga aturan" no. 1)
  for (const m of mejaBaru) emitTo([ROOM_STAF.penerima_tamu, ROOM_STAF.waiters], 'meja:berubah', bentukMeja(m));
  emitTo([ROOM_STAF.waiters, ROOM_STAF.kasir], 'kunjungan:baru', {
    id: kunjungan.id,
    jumlah_orang: kunjungan.jumlah_orang,
    waktu_duduk: kunjungan.waktu_duduk,
    durasi_menit: 0,
    meja: daftarMeja,
    jumlah_pesanan: 0,
    // Bentuk sama dengan item GET /sessions/active (kontrak): kunjungan baru belum punya pesanan, kecuali
    // pre-order dari waiting list yang belum dikirim ke dapur
    pesanan_belum_disajikan: preOrder ? 1 : 0,
    pre_order_menunggu: Boolean(preOrder),
    status_tagihan: 'belum_ada',
    bisa_pesan: true,
    pin: kunjungan.pin,
  });
  if (booking) {
    emitTo(ROOM_STAF.penerima_tamu, 'booking:berubah', {
      aksi: 'hadir',
      booking: { id: booking.id, kode: booking.kode, status: booking.status },
    });
  }
  const kabar = antrean ? kabarkanPerubahanAntrean(antrean.status, antrean) : Promise.resolve();

  return {
    hasil: {
      id: kunjungan.id,
      status: kunjungan.status,
      jumlah_orang: kunjungan.jumlah_orang,
      waktu_duduk: kunjungan.waktu_duduk,
      meja: daftarMeja,
      token: kunjungan.token,
      link_kunjungan: `/kunjungan/${kunjungan.token}`,
      // Disampaikan penerima tamu ke tamu: dipakai HP yang scan QR meja untuk membuka kunjungan ini
      pin: kunjungan.pin,
      // { id, jumlah_item, total } kalau tamu ini punya pre-order yang belum dikirim ke dapur
      pre_order: preOrder,
    },
    kabar,
  };
};

/**
 * Meja setiap kunjungan aktif: meja utama dulu, lalu meja tambahan (gabung meja), urut nomor.
 * Mengembalikan Map table_id meja utama -> [{ id, nomor }].
 */
export const bacaMejaKunjungan = async (idMejaUtama, koneksi = db) => {
  const peta = new Map(idMejaUtama.map((id) => [id, []]));
  if (idMejaUtama.length === 0) return peta;
  const baris = await koneksi('tables')
    .whereIn(koneksi.raw('coalesce(gabung_dengan, id)'), idMejaUtama)
    .orderByRaw('gabung_dengan IS NOT NULL, nomor')
    .select('id', 'nomor', koneksi.raw('coalesce(gabung_dengan, id) AS utama'));
  for (const { id, nomor, utama } of baris) peta.get(utama)?.push({ id, nomor });
  return peta;
};

/**
 * Nomor meja per kunjungan (Map id kunjungan -> ['M05', 'M06']), aman untuk riwayat (tagihan, laporan, survei):
 * kunjungan aktif = meja utama + meja yang sedang digabung; kunjungan selesai = meja utamanya saja, karena
 * tanda gabung dilepas saat selesai dan meja itu bisa sudah dipakai (atau digabung) tamu berikutnya.
 */
export const bacaNomorMejaKunjungan = async (idKunjungan, koneksi = db) => {
  const hasil = new Map();
  if (idKunjungan.length === 0) return hasil;
  const kunjungan = await koneksi('dining_sessions as k')
    .join('tables as t', 't.id', 'k.table_id')
    .whereIn('k.id', idKunjungan)
    .select('k.id', 'k.table_id', 'k.status', 't.nomor');
  const aktif = kunjungan.filter((k) => k.status === 'aktif');
  const gabungan = await bacaMejaKunjungan([...new Set(aktif.map((k) => k.table_id))], koneksi);
  for (const k of kunjungan) {
    hasil.set(k.id, k.status === 'aktif' ? (gabungan.get(k.table_id) ?? []).map((m) => m.nomor) : [k.nomor]);
  }
  return hasil;
};

/**
 * GET /sessions/active: kunjungan yang sedang berjalan, terlama duduk di atas.
 * jumlah_pesanan tidak menghitung pesanan dibatalkan. status_tagihan: belum_ada / belum_lunas / lunas; tagihan yang
 * dibuka ulang karena pesanan tambahan (tanpa bagian aktif) dihitung belum_ada (aturan-tagihan.js).
 * bisa_pesan: false setelah tagihan lunas atau ada bagian yang dibayar. pin: PIN meja kunjungan ini (staf menyampaikannya).
 * panggil_pelayan: waktu panggilan pelayan yang belum ditangani, atau null (panggil-pelayan.service.js).
 * waktu_lunas: kapan tagihan lunas (null kalau belum lunas), supaya staf tahu meja lunas yang lama belum diselesaikan.
 * pesanan_belum_disajikan > 0 berarti tagihan belum bisa dibuat (kasir, waiters); ikut menghitung pre-order dari
 * antrean tamu ini yang belum dikirim ke dapur (pre_order_menunggu).
 */
export const daftarKunjunganAktif = async () => {
  const kunjungan = await db('dining_sessions as k')
    .leftJoin('bills as b', 'b.dining_session_id', 'k.id')
    .where('k.status', 'aktif')
    .orderBy([{ column: 'k.waktu_duduk' }, { column: 'k.id' }])
    .select(
      'k.id',
      'k.table_id',
      'k.jumlah_orang',
      'k.waktu_duduk',
      'k.pin',
      kueriPanggilanTerbuka('k.id'),
      // Tanpa tagihan: b.status NULL, jadi CASE jatuh ke 'belum_ada' dan bisa_pesan = true
      db.raw(
        `CASE WHEN b.status = 'lunas' OR EXISTS (SELECT 1 FROM payments p WHERE p.bill_id = b.id AND p.status <> 'dibatalkan')
              THEN b.status ELSE 'belum_ada' END AS status_tagihan`,
      ),
      db.raw("CASE WHEN b.status = 'lunas' THEN b.waktu_lunas END AS waktu_lunas"),
      db.raw(
        `NOT coalesce(b.status = 'lunas' OR EXISTS (SELECT 1 FROM payments p WHERE p.bill_id = b.id AND p.status IN ('berhasil', 'menunggu_konfirmasi')), false)
           AS bisa_pesan`,
      ),
      db.raw('greatest(0, floor(extract(epoch FROM (now() - k.waktu_duduk)) / 60))::int AS durasi_menit'),
      db.raw(
        "(SELECT count(*)::int FROM orders o WHERE o.dining_session_id = k.id AND o.status <> 'dibatalkan') AS jumlah_pesanan",
      ),
      db.raw(
        "(SELECT count(*)::int FROM orders o WHERE (o.dining_session_id = k.id AND o.status IN ('diterima', 'dimasak', 'siap_saji')) OR (o.queue_entry_id = k.queue_entry_id AND o.status = 'pre_order')) AS pesanan_belum_disajikan",
      ),
      db.raw(
        "EXISTS (SELECT 1 FROM orders o WHERE o.queue_entry_id = k.queue_entry_id AND o.status = 'pre_order') AS pre_order_menunggu",
      ),
    );

  const meja = await bacaMejaKunjungan(kunjungan.map((k) => k.table_id));
  return {
    items: kunjungan.map((k) => ({
      id: k.id,
      jumlah_orang: k.jumlah_orang,
      waktu_duduk: k.waktu_duduk,
      durasi_menit: k.durasi_menit,
      meja: meja.get(k.table_id) ?? [],
      jumlah_pesanan: k.jumlah_pesanan,
      pesanan_belum_disajikan: k.pesanan_belum_disajikan,
      pre_order_menunggu: k.pre_order_menunggu,
      status_tagihan: k.status_tagihan ?? 'belum_ada',
      waktu_lunas: k.waktu_lunas,
      bisa_pesan: k.bisa_pesan,
      pin: k.pin,
      panggil_pelayan: k.panggil_pelayan,
    })),
  };
};

/**
 * PATCH /sessions/:id/finish (penerima tamu, kasir, manager).
 *
 * Dalam SATU transaksi: kunjungan `selesai` + waktu_selesai -> semua mejanya langsung `kosong` dan
 * `gabung_dengan` dikosongkan (satu UPDATE, karena CHECK tables_gabung_status_check) -> antrean asalnya yang
 * masih `hadir_sebagian` (sisa rombongan tidak pernah datang) ditutup jadi `duduk`, supaya nomor HP-nya tidak
 * tertahan sebagai antrean aktif. jumlah_hadir dibiarkan sebagai catatan berapa orang yang benar-benar datang.
 *
 * Ditolak bila masih ada yang harus dibayar (menu yang tidak dibatalkan) dan tagihannya belum lunas.
 * Kunjungan tanpa pesanan boleh langsung diselesaikan. Lunas TIDAK otomatis menyelesaikan kunjungan.
 * Sejak 30 Nov meja tidak lagi melewati `perlu_dibersihkan`: waiters mengosongkan meja begitu tamu pergi lalu
 * membersihkannya, karena saat ramai tamu baru sering sudah duduk sebelum meja dibersihkan.
 */
export const selesaikanKunjungan = async (id) => {
  const { kunjungan, meja, antrean } = await db.transaction(async (trx) => {
    const lama = await trx('dining_sessions').where({ id }).forUpdate().first();
    if (!lama) throw HttpError.notFound('Kunjungan tidak ditemukan');
    if (lama.status === 'selesai') throw HttpError.conflict('Kunjungan sudah selesai');

    const { ada_tagihan: adaTagihan } = await trx('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .where('o.dining_session_id', id)
      .whereNot('o.status', 'dibatalkan')
      .where('oi.dibatalkan', false)
      .first(trx.raw('count(*) > 0 AS ada_tagihan'));
    if (adaTagihan) {
      const tagihan = await trx('bills').where({ dining_session_id: id }).first('status');
      if (tagihan?.status !== 'lunas') throw HttpError.conflict('Tagihan belum lunas');
    }

    const mejaKunjungan = (await bacaMejaKunjungan([lama.table_id], trx)).get(lama.table_id);
    await trx('tables')
      .whereIn(
        'id',
        mejaKunjungan.map((m) => m.id),
      )
      .update({ status: 'kosong', gabung_dengan: null });

    const [selesai] = await trx('dining_sessions')
      .where({ id })
      .update({ status: 'selesai', waktu_selesai: trx.fn.now() })
      .returning(['id', 'status', 'jumlah_orang', 'waktu_duduk', 'waktu_selesai']);

    let antreanDitutup = null;
    if (lama.queue_entry_id) {
      [antreanDitutup] = await trx('queue_entries')
        .where({ id: lama.queue_entry_id, status: 'hadir_sebagian' })
        .update({ status: 'duduk' })
        .returning('*');
      // Pre-order yang tidak pernah dikirim ke dapur tidak ikut tertinggal sebagai pesanan menggantung
      await batalkanPreOrderMenunggu(trx, [lama.queue_entry_id], 'Kunjungan selesai sebelum pre-order dikirim ke dapur');
    }
    return { kunjungan: selesai, meja: mejaKunjungan, antrean: antreanDitutup ?? null };
  });

  // Kabar real-time setelah transaksi selesai (kontrak "Tiga aturan" no. 1)
  await kabarkanMeja(meja.map((m) => m.id));
  emitTo([ROOM_STAF.waiters, ROOM_STAF.kasir, roomKunjungan(id)], 'kunjungan:selesai', {
    id,
    meja,
    waktu_selesai: kunjungan.waktu_selesai,
  });
  const kabar = antrean ? kabarkanPerubahanAntrean('duduk', antrean) : Promise.resolve();

  return { hasil: { ...kunjungan, meja }, kabar };
};
