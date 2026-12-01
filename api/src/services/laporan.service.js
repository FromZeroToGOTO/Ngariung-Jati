/**
 * Laporan harian Excel (GET /reports/daily, kontrak API kelompok H, PRD FR-BILL-05).
 * File laporan-harian-YYYY-MM-DD-SIMULASI.xlsx, 5 sheet: Ringkasan, Tagihan, Pembayaran, Menu terjual, Menu dihapus.
 * Baris pertama setiap sheet: "LAPORAN SIMULASI — bukan transaksi keuangan nyata".
 *
 * Tanggal dibaca sebagai WIB:
 *   - Tagihan: tanggal tagihan dibuat. Total = subtotal menu + pajak (kolom terpisah sejak migration 011).
 *   - Pembayaran: tanggal dibayar (hanya yang `berhasil`). Bisa milik tagihan tanggal lain.
 *   - Menu terjual: tanggal pesanan masuk dapur; menu atau pesanan yang dibatalkan tidak dihitung
 *     (sama dengan definisi menu_terlaris di docs/metrik-dashboard.md).
 *   - Menu dihapus (1 Des): tanggal menu atau pesanannya dibatalkan, hanya pesanan yang sudah masuk dapur, beserta
 *     siapa yang menghapus (dibatalkan_peran, migration 012) dan alasannya.
 */
import ExcelJS from 'exceljs';
import { db } from '../db/knex.js';
import { bacaNomorMejaKunjungan } from './kunjungan.service.js';

export const PERINGATAN_SIMULASI = 'LAPORAN SIMULASI — bukan transaksi keuangan nyata';
const FORMAT_RUPIAH = '"Rp"#,##0';
const tanggalWib = (kolom) => `(${kolom} AT TIME ZONE 'Asia/Jakarta')::date`;

const LABEL = {
  tidak_dibagi: 'Tidak dibagi',
  bagi_rata: 'Bagi rata',
  per_item: 'Per menu',
  belum_lunas: 'Belum lunas',
  lunas: 'Lunas',
  qris_simulasi: 'QRIS (simulasi)',
  tunai_kasir: 'Tunai',
  meja: 'Meja',
  kasir: 'Kasir',
};

/** Peran yang menghapus menu, untuk kolom "Dihapus oleh" */
const LABEL_PENGHAPUS = {
  pelanggan: 'Tamu (HP)',
  penerima_tamu: 'Penerima tamu',
  waiters: 'Waiters',
  dapur: 'Dapur',
  kasir: 'Kasir',
  manager: 'Manager',
  sistem: 'Sistem (otomatis)',
};

const jamWib = (waktu) =>
  waktu
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .format(new Date(waktu))
        .replace(':', '.')
    : '';

const bacaData = async (tanggal) => {
  // Menu yang dihapus satu per satu, atau ikut terhapus karena pesanannya dibatalkan seluruhnya
  const batalItem = 'i.dibatalkan';
  const pilih = (kolomItem, kolomPesanan) => `CASE WHEN ${batalItem} THEN ${kolomItem} ELSE ${kolomPesanan} END`;
  const [tagihan, pembayaran, menu, kunjungan, dihapus] = await Promise.all([
    db('bills as b')
      .join('dining_sessions as k', 'k.id', 'b.dining_session_id')
      .whereRaw(`${tanggalWib('b.waktu_dibuat')} = ?`, [tanggal])
      .orderBy('b.nomor')
      .select('b.*', 'k.table_id'),
    db('payments as p')
      .join('bills as b', 'b.id', 'p.bill_id')
      .leftJoin('users as u', 'u.id', 'p.diterima_oleh')
      .where('p.status', 'berhasil')
      .whereRaw(`${tanggalWib('p.waktu_bayar')} = ?`, [tanggal])
      .orderBy([{ column: 'p.waktu_bayar' }, { column: 'p.id' }])
      .select('p.*', 'b.nomor', 'u.nama as diterima_oleh_nama'),
    db('order_items as i')
      .join('orders as o', 'o.id', 'i.order_id')
      .whereNot('o.status', 'dibatalkan')
      .where('i.dibatalkan', false)
      .whereRaw(`${tanggalWib('o.waktu_masuk_dapur')} = ?`, [tanggal])
      .groupBy('i.nama_menu', 'i.nama_varian')
      .orderBy([{ column: 'jumlah', order: 'desc' }, { column: 'i.nama_menu' }, { column: 'i.nama_varian' }])
      .select('i.nama_menu', 'i.nama_varian', db.raw('sum(i.jumlah)::int AS jumlah'), db.raw('sum(i.jumlah * i.harga_satuan)::int AS nilai')),
    db('dining_sessions').whereRaw(`${tanggalWib('waktu_duduk')} = ?`, [tanggal]).count('* as n').first(),
    db('order_items as i')
      .join('orders as o', 'o.id', 'i.order_id')
      .leftJoin('users as u', (j) => j.on(db.raw(`u.id = ${pilih('i.dibatalkan_oleh', 'o.dibatalkan_oleh')}`)))
      .whereNotNull('o.dining_session_id')
      .whereNotNull('o.waktu_masuk_dapur')
      .where((q) => q.where('i.dibatalkan', true).orWhere('o.status', 'dibatalkan'))
      .whereRaw(`${tanggalWib(pilih('i.waktu_batal', 'o.waktu_batal'))} = ?`, [tanggal])
      .orderByRaw(`${pilih('i.waktu_batal', 'o.waktu_batal')}, i.id`)
      .select(
        'o.dining_session_id',
        'i.nama_menu',
        'i.nama_varian',
        'i.jumlah',
        db.raw('i.jumlah * i.harga_satuan AS nilai'),
        db.raw(`${pilih('i.waktu_batal', 'o.waktu_batal')} AS waktu_batal`),
        db.raw(`${pilih('i.alasan_batal', 'o.alasan_batal')} AS alasan_batal`),
        db.raw(`${pilih('i.dibatalkan_peran', 'o.dibatalkan_peran')} AS dibatalkan_peran`),
        'u.nama as nama_penghapus',
      ),
  ]);

  const idTagihan = tagihan.map((t) => t.id);
  const [terbayar, meja] = await Promise.all([
    idTagihan.length
      ? db('payments').whereIn('bill_id', idTagihan).where('status', 'berhasil').groupBy('bill_id').select('bill_id', db.raw('sum(jumlah)::int AS jumlah'))
      : [],
    bacaNomorMejaKunjungan([...new Set([...tagihan, ...dihapus].map((t) => t.dining_session_id))]),
  ]);
  const terbayarPer = new Map(terbayar.map((t) => [t.bill_id, t.jumlah]));

  return {
    kunjungan: kunjungan.n,
    tagihan: tagihan.map((t) => ({
      ...t,
      meja: (meja.get(t.dining_session_id) ?? []).join(' + '),
      terbayar: terbayarPer.get(t.id) ?? 0,
    })),
    pembayaran,
    menu,
    dihapus: dihapus.map((d) => ({ ...d, meja: (meja.get(d.dining_session_id) ?? []).join(' + ') })),
  };
};

/** Lembar baru: baris 1 peringatan simulasi, baris 2 judul, baris 4 kepala kolom, isi mulai baris 5 */
const lembar = (buku, nama, judul, kolom) => {
  const ws = buku.addWorksheet(nama);
  ws.getCell('A1').value = PERINGATAN_SIMULASI;
  ws.getCell('A1').font = { bold: true, color: { argb: 'FFB3261E' } };
  ws.getCell('A2').value = judul;
  ws.getCell('A2').font = { bold: true, size: 13 };
  const kepala = ws.getRow(4);
  kepala.values = kolom.map((k) => k.judul);
  kepala.font = { bold: true };
  kepala.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8EDE0' } };
  kolom.forEach((k, i) => {
    ws.getColumn(i + 1).width = k.lebar;
  });
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  return ws;
};

/** Tambah satu baris; kolom bertanda `uang` diberi format rupiah */
const tambahBaris = (ws, kolom, nilai) => {
  const baris = ws.addRow(nilai);
  kolom.forEach((k, i) => {
    if (k.uang) baris.getCell(i + 1).numFmt = FORMAT_RUPIAH;
  });
  return baris;
};

/** Mengembalikan { namaFile, isi (Buffer) } */
export const buatLaporanHarian = async (tanggal) => {
  const data = await bacaData(tanggal);
  const buku = new ExcelJS.Workbook();
  buku.creator = 'Sumping.ai';
  buku.title = `Laporan harian ${tanggal} (SIMULASI)`;

  // ---------- Ringkasan ----------
  const jumlahUang = (daftar) => daftar.reduce((s, p) => s + p.jumlah, 0);
  const kolomRingkasan = [
    { judul: 'Keterangan', lebar: 42 },
    { judul: 'Nilai', lebar: 20 },
  ];
  const ringkasan = lembar(buku, 'Ringkasan', `Ringkasan ${tanggal} (WIB) · Warung Pengkolan Jati Cabang 2`, kolomRingkasan);
  const isiRingkasan = [
    ['Kunjungan (meja dibuka)', data.kunjungan, false],
    ['Tagihan dibuat', data.tagihan.length, false],
    ['Tagihan lunas', data.tagihan.filter((t) => t.status === 'lunas').length, false],
    ['Subtotal menu (tagihan dibuat)', data.tagihan.reduce((s, t) => s + t.subtotal, 0), true],
    ['Pajak (tagihan dibuat)', data.tagihan.reduce((s, t) => s + t.pajak, 0), true],
    ['Total tagihan dibuat', data.tagihan.reduce((s, t) => s + t.total, 0), true],
    ['Sisa belum dibayar (tagihan hari ini)', data.tagihan.reduce((s, t) => s + (t.total - t.terbayar), 0), true],
    ['Pembayaran berhasil', data.pembayaran.length, false],
    ['Uang diterima (simulasi)', jumlahUang(data.pembayaran), true],
    ['  QRIS (simulasi)', jumlahUang(data.pembayaran.filter((p) => p.metode === 'qris_simulasi')), true],
    ['  Tunai', jumlahUang(data.pembayaran.filter((p) => p.metode === 'tunai_kasir')), true],
    ['Porsi menu terjual', data.menu.reduce((s, m) => s + m.jumlah, 0), false],
    ['Porsi menu dihapus', data.dihapus.reduce((s, m) => s + m.jumlah, 0), false],
    ['Nilai menu dihapus (tidak ditagih)', data.dihapus.reduce((s, m) => s + m.nilai, 0), true],
  ];
  for (const [ket, nilai, uang] of isiRingkasan) {
    const baris = ringkasan.addRow([ket, nilai]);
    if (uang) baris.getCell(2).numFmt = FORMAT_RUPIAH;
  }

  // ---------- Tagihan ----------
  const kolomTagihan = [
    { judul: 'Nomor', lebar: 20 },
    { judul: 'Meja', lebar: 12 },
    { judul: 'Dibuat', lebar: 10 },
    { judul: 'Cara bagi', lebar: 14 },
    { judul: 'Bagian', lebar: 8 },
    { judul: 'Subtotal', lebar: 14, uang: true },
    { judul: 'Pajak', lebar: 12, uang: true },
    { judul: 'Total', lebar: 14, uang: true },
    { judul: 'Terbayar', lebar: 14, uang: true },
    { judul: 'Sisa', lebar: 14, uang: true },
    { judul: 'Status', lebar: 13 },
    { judul: 'Lunas', lebar: 10 },
  ];
  const wsTagihan = lembar(buku, 'Tagihan', `Tagihan dibuat ${tanggal}`, kolomTagihan);
  for (const t of data.tagihan) {
    tambahBaris(wsTagihan, kolomTagihan, [
      t.nomor,
      t.meja,
      jamWib(t.waktu_dibuat),
      LABEL[t.metode_split],
      t.jumlah_bagian,
      t.subtotal,
      t.pajak,
      t.total,
      t.terbayar,
      t.total - t.terbayar,
      LABEL[t.status],
      jamWib(t.waktu_lunas),
    ]);
  }

  // ---------- Pembayaran ----------
  const kolomBayar = [
    { judul: 'Waktu', lebar: 10 },
    { judul: 'Nomor tagihan', lebar: 20 },
    { judul: 'Bagian', lebar: 8 },
    { judul: 'Pembayar', lebar: 18 },
    { judul: 'Jumlah', lebar: 14, uang: true },
    { judul: 'Metode', lebar: 16 },
    { judul: 'Lokasi', lebar: 10 },
    { judul: 'Kode referensi', lebar: 16 },
    { judul: 'Diterima oleh', lebar: 18 },
  ];
  const wsBayar = lembar(buku, 'Pembayaran', `Pembayaran berhasil ${tanggal}`, kolomBayar);
  for (const p of data.pembayaran) {
    tambahBaris(wsBayar, kolomBayar, [
      jamWib(p.waktu_bayar),
      p.nomor,
      p.bagian_ke,
      p.nama_pembayar ?? '',
      p.jumlah,
      LABEL[p.metode] ?? p.metode,
      LABEL[p.lokasi] ?? p.lokasi,
      p.kode_referensi,
      p.diterima_oleh_nama ?? (p.lokasi === 'meja' ? 'Pelanggan (HP)' : ''),
    ]);
  }

  // ---------- Menu terjual ----------
  const kolomMenu = [
    { judul: 'Menu', lebar: 28 },
    { judul: 'Ukuran', lebar: 12 },
    { judul: 'Porsi', lebar: 8 },
    { judul: 'Nilai', lebar: 14, uang: true },
  ];
  const wsMenu = lembar(buku, 'Menu terjual', `Menu terjual ${tanggal} (menu dibatalkan tidak dihitung)`, kolomMenu);
  for (const m of data.menu) tambahBaris(wsMenu, kolomMenu, [m.nama_menu, m.nama_varian, m.jumlah, m.nilai]);

  // ---------- Menu dihapus (1 Des) ----------
  const kolomDihapus = [
    { judul: 'Waktu', lebar: 10 },
    { judul: 'Meja', lebar: 12 },
    { judul: 'Menu', lebar: 28 },
    { judul: 'Ukuran', lebar: 12 },
    { judul: 'Porsi', lebar: 8 },
    { judul: 'Nilai', lebar: 14, uang: true },
    { judul: 'Dihapus oleh', lebar: 26 },
    { judul: 'Alasan', lebar: 32 },
  ];
  const wsDihapus = lembar(buku, 'Menu dihapus', `Menu dihapus ${tanggal} (tidak ditagih)`, kolomDihapus);
  for (const d of data.dihapus) {
    const peran = LABEL_PENGHAPUS[d.dibatalkan_peran] ?? '';
    tambahBaris(wsDihapus, kolomDihapus, [
      jamWib(d.waktu_batal),
      d.meja,
      d.nama_menu,
      d.nama_varian,
      d.jumlah,
      d.nilai,
      d.nama_penghapus ? `${peran || 'Staf'} (${d.nama_penghapus})` : peran,
      d.alasan_batal ?? '',
    ]);
  }

  return { namaFile: `laporan-harian-${tanggal}-SIMULASI.xlsx`, isi: Buffer.from(await buku.xlsx.writeBuffer()) };
};
