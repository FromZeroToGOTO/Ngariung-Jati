/**
 * Mendudukkan pelanggan (POST /sessions, kontrak API kelompok B).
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
import { emitTo, ROOM_STAF } from '../realtime/socket.js';
import { buatToken, kabarkanPerubahanAntrean } from './antrean.service.js';
import { bentukMeja, kueriMeja } from './meja.service.js';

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
        if (booking.status === 'batal_otomatis') {
          throw HttpError.conflict('Booking sudah dibatalkan otomatis karena terlambat');
        }
        if (booking.status !== 'aktif') throw HttpError.conflict(TIDAK_BISA_DIDUDUKKAN);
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
