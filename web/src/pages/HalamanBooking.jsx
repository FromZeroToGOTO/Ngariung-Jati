import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import FormBooking from "../components/FormBooking";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { api } from "../lib/api";
import { ambilTokenBooking, formatJam, hapusTokenBooking, simpanTokenBooking, tanggalPendek } from "../lib/booking";
import "./HalamanAntreanPelanggan.css";
import "./HalamanBooking.css";

// Booking tempat (/booking): pilih tanggal dan jam, isi data, lalu ke halaman booking /booking/:token.
// Aturan (hari, batas waktu, toleransi telat) dari GET /public/info; semuanya tetap diperiksa backend.

function LangkahBooking() {
  return (
    <ol className="langkah">
      <li>
        <span className="langkah__no">1</span>
        <p>
          Pilih tanggal dan jam datang
          <small>Senin–Jumat, kecuali libur nasional</small>
        </p>
      </li>
      <li>
        <span className="langkah__no">2</span>
        <p>Isi nama dan nomor WhatsApp</p>
      </li>
      <li>
        <span className="langkah__no">3</span>
        <p>
          Tunjukkan kode booking ke penerima tamu
          <small>Tanpa DP, tidak ada minimal jumlah orang</small>
        </p>
      </li>
    </ol>
  );
}

export default function HalamanBooking() {
  const navigate = useNavigate();
  const [info, setInfo] = useState(null); // GET /public/info: aturan booking
  const [bookingAktif, setBookingAktif] = useState(null); // booking aktif yang tersimpan di HP ini

  useEffect(() => {
    let batal = false;
    api
      .get("/public/info")
      .then(({ data }) => !batal && setInfo(data.data))
      .catch(() => {
        /* info hanya pelengkap: formulir tetap bisa dipakai */
      });
    return () => {
      batal = true;
    };
  }, []);

  // HP ini sudah punya booking aktif? Tampilkan pintasan ke halaman bookingnya
  useEffect(() => {
    const token = ambilTokenBooking();
    if (!token) return undefined;
    let batal = false;
    api
      .get(`/public/bookings/${token}`)
      .then(({ data }) => {
        if (batal) return;
        if (data.data.status === "aktif") setBookingAktif({ ...data.data, token });
        else hapusTokenBooking();
      })
      .catch((error) => {
        if (error.response?.status === 404) hapusTokenBooking();
      });
    return () => {
      batal = true;
    };
  }, []);

  return (
    <KerangkaPelanggan
      label="Booking tempat"
      judul="Pesan tempat dulu."
      samping={<LangkahBooking />}
      foto={FOTO_SAUNG}
      kembali="/"
    >
      {bookingAktif && (
        <Link className="kartu antrean-aktif muncul" to={`/booking/${bookingAktif.token}`}>
          <span className="kode-booking">{bookingAktif.kode}</span>
          <span className="antrean-aktif__teks">
            <span>Kamu sudah punya booking</span>
            <span className="teks-redup angka">
              {tanggalPendek(bookingAktif.tanggal)}, pukul {formatJam(bookingAktif.jam)}
            </span>
          </span>
          <Ikon nama="kanan" />
        </Link>
      )}

      <section className="kartu muncul" aria-labelledby="judul-booking">
        <h2 id="judul-booking" className="booking-pengantar__judul">
          Booking meja
        </h2>
        <p className="booking-pengantar">
          {info
            ? `${info.booking.hari}, paling lambat ${info.booking.min_jam_sebelum} jam sebelum datang. ` +
              `Datang paling lambat ${info.booking.toleransi_telat_menit} menit setelah jam booking; lewat dari itu booking batal otomatis.`
            : "Senin–Jumat. Datang tepat waktu; lewat dari batas toleransi, booking batal otomatis."}
        </p>
        <FormBooking
          onBerhasil={(data) => {
            simpanTokenBooking(data.token);
            navigate(`/booking/${data.token}`, { state: { baru: true } });
          }}
        />
      </section>

      {/* Waiting list hanya dibuka di jam buka, jadi tautannya disembunyikan saat restoran jelas sedang tutup */}
      {info?.buka_sekarang !== false && (
        <p className="booking-lain teks-redup">
          Mau datang sekarang? <Link className="tautan" to="/antrean">Daftar waiting list</Link>
        </p>
      )}
      <p className="booking-lain teks-redup">
        Sudah booking? <Link className="tautan" to="/booking/cek">Cek booking pakai kode</Link>
      </p>
    </KerangkaPelanggan>
  );
}
