import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { ambilTokenBooking, hapusTokenBooking, simpanTokenBooking } from "../lib/booking";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import FormBooking from "../components/FormBooking";

// Halaman booking pelanggan (/booking): POST /public/bookings, tanpa login dan tanpa DP
export default function HalamanBooking() {
  const navigate = useNavigate();
  const [bookingAktif, setBookingAktif] = useState(null); // { token, kode } yang tersimpan di HP ini

  // HP ini sudah punya booking aktif? Tampilkan pintasan ke halamannya
  useEffect(() => {
    const token = ambilTokenBooking();
    if (!token) return;
    api
      .get(`/public/bookings/${token}`)
      .then(({ data }) => {
        if (data.data.status === "aktif") setBookingAktif({ token, kode: data.data.kode });
        else hapusTokenBooking();
      })
      .catch((error) => {
        if (error.response?.status === 404) hapusTokenBooking();
      });
  }, []);

  return (
    <KerangkaPelanggan judul="Booking tempat">
      {bookingAktif && (
        <p className="kartu antrean-p__pemberitahuan">
          Kamu sudah punya booking aktif <strong>{bookingAktif.kode}</strong>.{" "}
          <Link to={`/booking/${bookingAktif.token}`}>Lihat booking</Link>
        </p>
      )}

      <FormBooking
        onBerhasil={(data) => {
          simpanTokenBooking(data.token);
          navigate(`/booking/${data.token}`);
        }}
      />

      <p className="teks-redup antrean-p__catatan">
        Mau datang sekarang? <Link to="/antrean">Ambil nomor antrean</Link>
      </p>
    </KerangkaPelanggan>
  );
}
