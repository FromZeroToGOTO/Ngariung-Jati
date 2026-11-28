/**
 * Kunjungan (kontrak API kelompok B):
 *   POST /sessions              mendudukkan pelanggan
 *   GET /sessions/active        kunjungan yang sedang berlangsung
 *   PATCH /sessions/:id/finish  tamu selesai, semua mejanya jadi perlu_dibersihkan
 *
 * Riwayat meja: setiap meja yang dipakai (utama dan tambahan) dicatat di dining_session_tables dan tidak
 * pernah dihapus, karena lama pemakaian meja dipakai model estimasi waktu tunggu.
 *
 * Mendudukkan pelanggan (POST /sessions):
 *
 * Dalam SATU transaksi: kunci & cek semua meja `kosong` dan aktif -> buat kunjungan (token acak,
 * waktu_duduk) -> meja jadi `terisi` (meja tambahan diberi `gabung_dengan` ke meja utama) -> antrean jadi
 * `duduk` (atau `hadir_sebagian` kalau orangnya kurang dari yang didaftarkan) -> booking jadi `hadir`.
 * Kabar real-time dikirim setelah transaksi selesai.
 *
 * Unique index "satu meja satu kunjungan aktif" di database menjadi pengaman terakhir kalau dua penerima
 * tamu menekan bersamaan.
 */
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { emitTo, ROOM_STAF, roomKunjungan } from '../realtime/socket.js';
import { buatToken, kabarkanPerubahanAntrean } from './antrean.service.js';
import { bentukMeja, kueriMeja } from './meja.service.js';
import { periksaBookingBisaHadir, toleransiTelatMenit } from './booking.service.js';

const TIDAK_BISA_DIDUDUKKAN = 'Antrean ini tidak bisa didudukkan';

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
        // Pesan untuk booking yang sudah hadir/dibatalkan mengikuti kontrak POST /sessions
        if (!['aktif', 'batal_otomatis'].includes(booking.status)) throw HttpError.conflict(TIDAK_BISA_DIDUDUKKAN);
        // Aktif, untuk hari ini, dan belum lewat toleransi telat
        periksaBookingBisaHadir(booking, await toleransiTelatMenit(trx));
      }

      const [mejaUtama, ...mejaTambahan] = urutMeja;
      const [kunjungan] = await trx('dining_sessions')
        .insert({
          table_id: mejaUtama.id,
          queue_entry_id: antrean?.id ?? null,
          booking_id: booking?.id ?? null,
          jumlah_orang: data.jumlah_orang,
          token: buatToken(),
          didudukkan_oleh: idStaf,
        })
        .returning('*');

      // Riwayat meja kunjungan ini (meja utama + meja tambahan)
      await trx('dining_session_tables').insert(
        urutMeja.map((m, i) => ({ dining_session_id: kunjungan.id, table_id: m.id, utama: i === 0 })),
      );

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
      return { kunjungan, urutMeja, mejaBaru, antrean, booking };
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'dining_sessions_table_aktif_unique') {
      throw HttpError.conflict('Meja sedang dipakai');
    }
    throw err;
  }

  const { kunjungan, urutMeja, mejaBaru, antrean, booking } = hasilTransaksi;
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
    status_tagihan: 'belum_ada',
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
    },
    kabar,
  };
};

/** Selisih menit dari waktu duduk sampai sekarang (atau sampai selesai) */
const durasiMenit = (mulai, sampai = new Date()) =>
  Math.max(0, Math.floor((new Date(sampai) - new Date(mulai)) / 60_000));

/** Meja tiap kunjungan dari riwayat meja, meja utama dulu: { [idKunjungan]: [{ id, nomor }] } */
const mejaPerKunjungan = async (idKunjungan, koneksi = db) => {
  const baris = await koneksi('dining_session_tables as dt')
    .join('tables as t', 't.id', 'dt.table_id')
    .whereIn('dt.dining_session_id', idKunjungan)
    .orderBy([
      { column: 'dt.utama', order: 'desc' },
      { column: 't.nomor' },
    ])
    .select('dt.dining_session_id', 't.id', 't.nomor');
  const hasil = {};
  for (const b of baris) (hasil[b.dining_session_id] ??= []).push({ id: b.id, nomor: b.nomor });
  return hasil;
};

/** GET /sessions/active : kunjungan aktif, paling lama duduk di atas */
export const daftarKunjunganAktif = async () => {
  const kunjungan = await db('dining_sessions as k')
    .where('k.status', 'aktif')
    .leftJoin('bills as b', 'b.dining_session_id', 'k.id')
    .select(
      'k.id',
      'k.jumlah_orang',
      'k.waktu_duduk',
      'b.status as status_bill',
      db.raw(
        "(SELECT count(*)::int FROM orders o WHERE o.dining_session_id = k.id AND o.status <> 'dibatalkan') AS jumlah_pesanan",
      ),
    )
    .orderBy([{ column: 'k.waktu_duduk' }, { column: 'k.id' }]);

  const meja = await mejaPerKunjungan(kunjungan.map((k) => k.id));
  const sekarang = new Date();
  return {
    items: kunjungan.map((k) => ({
      id: k.id,
      jumlah_orang: k.jumlah_orang,
      waktu_duduk: k.waktu_duduk,
      durasi_menit: durasiMenit(k.waktu_duduk, sekarang),
      meja: meja[k.id] ?? [],
      jumlah_pesanan: k.jumlah_pesanan,
      status_tagihan: k.status_bill ?? 'belum_ada',
    })),
  };
};

/**
 * PATCH /sessions/:id/finish. Dalam satu transaksi: kunjungan selesai (waktu_selesai terisi), semua mejanya
 * jadi perlu_dibersihkan dan gabung_dengan dikosongkan (satu UPDATE, sesuai CHECK di tabel tables).
 * Ditolak kalau ada pesanan yang belum dibayar lunas. Kunjungan tanpa pesanan boleh langsung selesai.
 */
export const selesaikanKunjungan = async (id) => {
  const { kunjungan, mejaBaru, daftarMeja } = await db.transaction(async (trx) => {
    let k = await trx('dining_sessions').where({ id }).forUpdate().first();
    if (!k) throw HttpError.notFound('Kunjungan tidak ditemukan');
    if (k.status === 'selesai') throw HttpError.conflict('Kunjungan sudah selesai');

    const { jumlah } = await trx('orders')
      .where({ dining_session_id: id })
      .whereNot({ status: 'dibatalkan' })
      .count('* as jumlah')
      .first();
    if (Number(jumlah) > 0) {
      const tagihan = await trx('bills').where({ dining_session_id: id }).first();
      if (tagihan?.status !== 'lunas') throw HttpError.conflict('Tagihan belum lunas');
    }

    [k] = await trx('dining_sessions')
      .where({ id })
      .update({ status: 'selesai', waktu_selesai: trx.fn.now() })
      .returning('*');

    const idMeja = await trx('dining_session_tables').where({ dining_session_id: id }).pluck('table_id');
    // Kunci dengan urutan id yang sama seperti POST /sessions supaya tidak saling menunggu
    await trx('tables').whereIn('id', idMeja).orderBy('id').forUpdate();
    await trx('tables').whereIn('id', idMeja).update({ status: 'perlu_dibersihkan', gabung_dengan: null });

    const meja = (await mejaPerKunjungan([id], trx))[id] ?? [];
    return { kunjungan: k, mejaBaru: await kueriMeja(trx).whereIn('t.id', idMeja), daftarMeja: meja };
  });

  // Kabar real-time setelah transaksi selesai
  for (const m of mejaBaru) emitTo([ROOM_STAF.penerima_tamu, ROOM_STAF.waiters], 'meja:berubah', bentukMeja(m));
  emitTo([ROOM_STAF.waiters, ROOM_STAF.kasir, roomKunjungan(kunjungan.id)], 'kunjungan:selesai', {
    id: kunjungan.id,
    meja: daftarMeja,
    waktu_selesai: kunjungan.waktu_selesai,
  });

  return {
    id: kunjungan.id,
    status: kunjungan.status,
    jumlah_orang: kunjungan.jumlah_orang,
    waktu_duduk: kunjungan.waktu_duduk,
    waktu_selesai: kunjungan.waktu_selesai,
    durasi_menit: durasiMenit(kunjungan.waktu_duduk, kunjungan.waktu_selesai),
    meja: daftarMeja,
  };
};
