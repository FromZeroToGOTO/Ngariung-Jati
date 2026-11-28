import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, getErrorMessage } from "../lib/api";
import {
  MAKS_ORANG,
  STATUS_AKTIF,
  ambilTokenAntrean,
  hapusTokenAntrean,
  rapikanNomorHp,
  simpanTokenAntrean,
} from "../lib/antrean";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import "./HalamanAntreanPelanggan.css";

// Halaman dari QR di pintu masuk: POST /public/queue (tanpa login)

// Pemeriksaan cepat di browser; pemeriksaan utama tetap di backend
function periksa({ nama, noHp, jumlahOrang }) {
  const galat = {};
  if (nama.trim().length < 2) galat.nama = "Nama minimal 2 huruf";
  if (!rapikanNomorHp(noHp)) galat.no_hp = "Nomor HP tidak valid, contoh 081234567890";
  if (jumlahOrang < 1 || jumlahOrang > MAKS_ORANG) galat.jumlah_orang = `Jumlah orang 1–${MAKS_ORANG}`;
  return galat;
}

// Saat 400, backend mengirim errors: [{ field: 'no_hp', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

export default function HalamanDaftarAntrean() {
  const navigate = useNavigate();
  const [nama, setNama] = useState("");
  const [noHp, setNoHp] = useState("");
  const [jumlahOrang, setJumlahOrang] = useState(2);
  const [galat, setGalat] = useState({});
  const [pesan, setPesan] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [antreanAktif, setAntreanAktif] = useState(null); // { token, nomor } yang tersimpan di HP ini

  // HP ini sudah punya antrean aktif? Tampilkan pintasan ke halaman statusnya
  useEffect(() => {
    const token = ambilTokenAntrean();
    if (!token) return;
    api
      .get(`/public/queue/${token}`)
      .then(({ data }) => {
        if (STATUS_AKTIF.includes(data.data.status)) setAntreanAktif({ token, nomor: data.data.nomor });
        else hapusTokenAntrean();
      })
      .catch((error) => {
        if (error.response?.status === 404) hapusTokenAntrean();
      });
  }, []);

  async function kirim(e) {
    e.preventDefault();
    setPesan("");
    const galatBrowser = periksa({ nama, noHp, jumlahOrang });
    setGalat(galatBrowser);
    if (Object.keys(galatBrowser).length > 0) return;

    setSedangKirim(true);
    try {
      const { data } = await api.post("/public/queue", {
        nama: nama.trim(),
        no_hp: noHp,
        jumlah_orang: jumlahOrang,
      });
      simpanTokenAntrean(data.data.token);
      navigate(`/antrean/${data.data.token}`);
    } catch (error) {
      // 400 → per field; 409 (nomor HP masih antre / restoran tutup) dan 429 → pesan umum dari backend
      const perField = ambilErrorPerField(error);
      setGalat(perField);
      setPesan(Object.keys(perField).length > 0 ? "" : getErrorMessage(error));
    } finally {
      setSedangKirim(false);
    }
  }

  const ubahJumlah = (selisih) =>
    setJumlahOrang((n) => Math.min(MAKS_ORANG, Math.max(1, n + selisih)));

  return (
    <KerangkaPelanggan judul="Daftar waiting list">
      {antreanAktif && (
        <p className="kartu antrean-p__pemberitahuan">
          Kamu sudah punya antrean aktif <strong>{antreanAktif.nomor}</strong>.{" "}
          <Link to={`/antrean/${antreanAktif.token}`}>Lihat status →</Link>
        </p>
      )}

      <form className="kartu antrean-p__form" onSubmit={kirim} noValidate>
        <p className="antrean-p__pengantar">
          Restoran sedang penuh. Isi data di bawah, lalu pantau giliranmu langsung dari HP.
        </p>

        <div className="field">
          <label htmlFor="nama">Nama</label>
          <input
            id="nama"
            value={nama}
            onChange={(e) => setNama(e.target.value)}
            placeholder="Nama pemesan"
            autoComplete="name"
            maxLength={100}
            disabled={sedangKirim}
            aria-invalid={Boolean(galat.nama)}
          />
          {galat.nama && <p className="field__error">{galat.nama}</p>}
        </div>

        <div className="field">
          <label htmlFor="no_hp">Nomor HP (WhatsApp)</label>
          <input
            id="no_hp"
            type="tel"
            inputMode="tel"
            value={noHp}
            onChange={(e) => setNoHp(e.target.value)}
            placeholder="081234567890"
            autoComplete="tel"
            disabled={sedangKirim}
            aria-invalid={Boolean(galat.no_hp)}
          />
          {galat.no_hp && <p className="field__error">{galat.no_hp}</p>}
        </div>

        <div className="field">
          <span className="antrean-p__label">Jumlah orang</span>
          <div className="antrean-p__stepper">
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => ubahJumlah(-1)}
              disabled={sedangKirim || jumlahOrang <= 1}
              aria-label="Kurangi jumlah orang"
            >
              −
            </button>
            <output aria-live="polite">{jumlahOrang} orang</output>
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => ubahJumlah(1)}
              disabled={sedangKirim || jumlahOrang >= MAKS_ORANG}
              aria-label="Tambah jumlah orang"
            >
              +
            </button>
          </div>
          {galat.jumlah_orang && <p className="field__error">{galat.jumlah_orang}</p>}
        </div>

        {pesan && (
          <p className="pesan-error" role="alert">
            {pesan}
          </p>
        )}

        <button className="tombol tombol--utama tombol--penuh antrean-p__kirim" type="submit" disabled={sedangKirim}>
          {sedangKirim ? "Mendaftarkan..." : "Ambil nomor antrean"}
        </button>
      </form>

      <p className="teks-redup antrean-p__catatan">
        Nomor HP hanya dipakai untuk memberi tahu giliranmu lewat WhatsApp.
      </p>
      <p className="teks-redup antrean-p__catatan">
        Mau datang di hari lain (Senin–Jumat)? <Link to="/booking">Booking tempat dulu</Link>
      </p>
      <p className="teks-redup antrean-p__catatan">
        <Link to="/menu">Lihat menu dan harga</Link>
      </p>
    </KerangkaPelanggan>
  );
}
