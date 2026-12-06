import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { saringNomorHp } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import { simpanTokenBooking } from "../lib/booking";
import "./HalamanAntreanPelanggan.css";
import "./HalamanBooking.css";

// Cek booking (/booking/cek, revisi tim 7 Des): pelanggan tidak login, jadi kalau link status bookingnya hilang
// (riwayat terhapus, ganti HP) ia membuka lagi lewat KODE BOOKING + NOMOR HP saat booking.
// POST /public/bookings/cek -> { token, link_booking } -> halaman status booking. Token disimpan lagi di HP ini.

export default function HalamanCekBooking() {
  const navigate = useNavigate();
  const [kode, setKode] = useState("");
  const [noHp, setNoHp] = useState("");
  const [galat, setGalat] = useState("");
  const [sedang, setSedang] = useState(false);

  async function cek(e) {
    e.preventDefault();
    if (!kode.trim() || !noHp.trim()) {
      setGalat("Isi kode booking dan nomor HP yang dipakai saat booking");
      return;
    }
    setSedang(true);
    setGalat("");
    try {
      const { data } = await api.post("/public/bookings/cek", { kode: kode.trim(), no_hp: noHp });
      simpanTokenBooking(data.data.token);
      navigate(data.data.link_booking);
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setSedang(false);
    }
  }

  return (
    <KerangkaPelanggan label="Booking tempat" judul="Cek booking." foto={FOTO_SAUNG} tengah kembali="/">
      <form className="kartu cek-booking" onSubmit={cek} noValidate>
        <p className="teks-redup">
          Lupa tanggal atau jam bookingmu? Masukkan kode booking dan nomor HP yang kamu pakai saat booking.
        </p>

        <div className="field">
          <label className="field__label" htmlFor="cek-kode">
            Kode booking
          </label>
          <input
            id="cek-kode"
            value={kode}
            onChange={(e) => setKode(e.target.value.toUpperCase())}
            placeholder="BK-A7K2"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            disabled={sedang}
          />
        </div>

        <div className="field">
          <label className="field__label" htmlFor="cek-hp">
            Nomor HP (WhatsApp)
          </label>
          <input
            id="cek-hp"
            type="tel"
            inputMode="tel"
            value={noHp}
            onChange={(e) => setNoHp(saringNomorHp(e.target.value))}
            placeholder="081234567890"
            autoComplete="tel"
            maxLength={16}
            disabled={sedang}
          />
        </div>

        {galat && (
          <p className="pesan-error" role="alert">
            <Ikon nama="peringatan" />
            <span>{galat}</span>
          </p>
        )}

        <button type="submit" className="tombol tombol--utama tombol--besar tombol--penuh" disabled={sedang}>
          {sedang && <span className="spinner" aria-hidden="true" />}
          {sedang ? "Mencari booking" : "Cek booking"}
        </button>

        <p className="teks-redup cek-booking__bawah">
          Belum booking? <Link to="/booking">Booking tempat</Link>
        </p>
      </form>
    </KerangkaPelanggan>
  );
}
