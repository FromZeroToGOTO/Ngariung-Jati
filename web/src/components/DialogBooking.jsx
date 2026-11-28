import { useEffect, useRef, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { formatJamWib } from "../lib/antrean";
import { LABEL_STATUS_BOOKING, formatTanggalPanjang, tanggalDariWaktu, tanggalWib } from "../lib/booking";
import "./DialogDudukkan.css";
import "../pages/HalamanMeja.css"; // rincian dan kotak konfirmasi

/**
 * Jendela satu booking di halaman booking penerima tamu.
 * Booking aktif HARI INI saat tamunya datang:
 *   - "Dudukkan" -> DialogDudukkan (POST /sessions + booking_id), kalau ada meja kosong
 *   - "Masuk antrean" -> POST /queue + booking_id (antre di bawah walk-in), kalau meja belum siap
 * Booking aktif mana pun boleh dibatalkan (PATCH /bookings/:id/status) dan diingatkan lewat WhatsApp.
 */
export default function DialogBooking({ booking, onTutup, onBerubah, onDudukkan }) {
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");
  const [konfirmasiBatal, setKonfirmasiBatal] = useState(false);
  const [hasilAntre, setHasilAntre] = useState(null);

  // <dialog> bawaan browser: showModal() memberi latar gelap, mengunci fokus, dan Esc memicu "cancel"
  const refDialog = useRef(null);
  useEffect(() => {
    const dialog = refDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  async function kirim(permintaan) {
    setSedangKirim(true);
    setGalat("");
    try {
      return await permintaan();
    } catch (error) {
      setGalat(getErrorMessage(error));
      setKonfirmasiBatal(false);
      return null;
    } finally {
      setSedangKirim(false);
    }
  }

  async function masukAntrean() {
    const res = await kirim(() => api.post("/queue", { booking_id: booking.id }));
    if (res) setHasilAntre(res.data.data);
  }

  async function batalkan() {
    const res = await kirim(() => api.patch(`/bookings/${booking.id}/status`, { status: "dibatalkan" }));
    if (res) onBerubah();
  }

  // Setelah masuk antrean, menutup jendela = data diambil ulang
  const tutup = hasilAntre ? onBerubah : onTutup;
  const hariIni = tanggalDariWaktu(booking.waktu_booking) === tanggalWib(0);
  const bisaDatang = booking.status === "aktif" && hariIni;

  let aksi = null;
  if (hasilAntre) {
    aksi = (
      <>
        <p className="dialog__saran" role="status">
          Masuk antrean dengan nomor <strong>{hasilAntre.nomor}</strong>, posisi {hasilAntre.posisi} (di bawah walk-in).
        </p>
        <button type="button" className="tombol tombol--utama tombol--penuh" onClick={onBerubah}>
          Selesai
        </button>
      </>
    );
  } else if (booking.status === "aktif") {
    aksi = (
      <>
        {bisaDatang ? (
          <div className="booking-dialog__datang">
            <p className="dialog__label">Tamu sudah datang?</p>
            <button
              type="button"
              className="tombol tombol--utama tombol--penuh"
              onClick={() => onDudukkan(booking)}
              disabled={sedangKirim}
            >
              Dudukkan sekarang
            </button>
            <button type="button" className="tombol tombol--garis tombol--penuh" onClick={masukAntrean} disabled={sedangKirim}>
              {sedangKirim ? "Menyimpan..." : "Meja belum siap, masuk antrean"}
            </button>
          </div>
        ) : (
          <p className="teks-redup">Tombol kedatangan muncul di hari booking.</p>
        )}

        <a className="tombol tombol--lembut tombol--penuh" href={booking.link_wa_pelanggan} target="_blank" rel="noreferrer">
          Kirim pengingat lewat WhatsApp
        </a>

        {konfirmasiBatal ? (
          <div className="meja-konfirmasi">
            <p>
              Batalkan booking <strong>{booking.kode}</strong> atas nama {booking.nama}?
            </p>
            <div className="meja-konfirmasi__tombol">
              <button type="button" className="tombol tombol--utama" onClick={batalkan} disabled={sedangKirim}>
                {sedangKirim ? "Menyimpan..." : "Ya, batalkan"}
              </button>
              <button type="button" className="tombol tombol--garis" onClick={() => setKonfirmasiBatal(false)}>
                Tidak
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="tombol tombol--lembut tombol--penuh" onClick={() => setKonfirmasiBatal(true)}>
            Batalkan booking
          </button>
        )}
      </>
    );
  }

  return (
    // Klik di latar gelap (di luar isi) menutup jendela: target klik = elemen <dialog> itu sendiri
    <dialog
      ref={refDialog}
      className="dialog"
      aria-labelledby="judul-booking"
      onCancel={(e) => {
        e.preventDefault();
        tutup();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) tutup();
      }}
    >
      <div className="dialog__isi">
        <div className="dialog__kepala">
          <h2 id="judul-booking">
            Booking <span className="nomor-antrean">{booking.kode}</span>
          </h2>
          <button
            type="button"
            className="dialog__tutup"
            onClick={tutup}
            aria-label="Tutup"
          >
            ×
          </button>
        </div>

        <dl className="meja-rincian">
          <div>
            <dt>Nama</dt>
            <dd>{booking.nama}</dd>
          </div>
          <div>
            <dt>Jumlah orang</dt>
            <dd>{booking.jumlah_orang} orang</dd>
          </div>
          <div>
            <dt>Datang</dt>
            <dd>
              {formatTanggalPanjang(tanggalDariWaktu(booking.waktu_booking))}, {formatJamWib(booking.waktu_booking)}
            </dd>
          </div>
          <div>
            <dt>Paling lambat</dt>
            <dd>{formatJamWib(booking.batas_hadir)}</dd>
          </div>
          <div>
            <dt>Nomor HP</dt>
            <dd>{booking.no_hp}</dd>
          </div>
          {booking.catatan && (
            <div>
              <dt>Catatan</dt>
              <dd>{booking.catatan}</dd>
            </div>
          )}
          <div>
            <dt>Status</dt>
            <dd>{LABEL_STATUS_BOOKING[booking.status] ?? booking.status}</dd>
          </div>
          <div>
            <dt>Dibuat</dt>
            <dd>{booking.sumber === "staf" ? "Oleh staf (telepon/WA)" : "Online oleh pelanggan"}</dd>
          </div>
        </dl>

        {aksi}

        {galat && (
          <p className="pesan-error" role="alert">
            {galat}
          </p>
        )}
      </div>
    </dialog>
  );
}
