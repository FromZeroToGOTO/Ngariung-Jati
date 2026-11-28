import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { api, getErrorMessage } from "../lib/api";
import "./HalamanBeranda.css";

// Beranda pelanggan (/): info restoran dari GET /public/info + jalan pintas ke waiting list dan menu.
// Pelanggan biasanya datang lewat QR (pintu masuk -> /antrean, meja -> /m/:qr); halaman ini untuk yang membuka
// alamat situs langsung. Info diambil ulang tiap menit supaya status buka/tutup tetap benar.

const formatJam = (jam) => jam.replace(":", ".");
const linkWa = (wa) => `https://wa.me/${wa}`;
const linkPeta = (alamat) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(alamat)}`;

export default function HalamanBeranda() {
  const [info, setInfo] = useState(null);
  const [galat, setGalat] = useState("");

  useEffect(() => {
    let batal = false;
    const muat = () =>
      api
        .get("/public/info")
        .then(({ data }) => {
          if (batal) return;
          setInfo(data.data);
          setGalat("");
        })
        .catch((error) => !batal && setGalat(getErrorMessage(error)));
    void muat();
    const pewaktu = setInterval(() => void muat(), 60_000);
    return () => {
      batal = true;
      clearInterval(pewaktu);
    };
  }, []);

  return (
    <KerangkaPelanggan label="Warung Pengkolan Jati 2" judul="Wilujeng sumping." foto={FOTO_SAUNG}>
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      <section className="kartu beranda-status" aria-live="polite">
        {info ? (
          <>
            <p className={"beranda-status__keadaan" + (info.buka_sekarang ? " beranda-status__keadaan--buka" : "")}>
              <span className="beranda-status__titik" aria-hidden="true" />
              {info.buka_sekarang ? "Buka sekarang" : "Sedang tutup"}
            </p>
            <p className="teks-redup angka">
              Jam buka {formatJam(info.jam_buka)}–{formatJam(info.jam_tutup)} WIB
            </p>
          </>
        ) : (
          <span className="kerangka-muat" style={{ height: 48 }} />
        )}
      </section>

      <nav className="beranda-aksi" aria-label="Mau apa hari ini">
        <Link className="kartu beranda-aksi__item" to="/antrean">
          <span className="beranda-aksi__ikon">
            <Ikon nama="tiket" />
          </span>
          <span className="beranda-aksi__teks">
            <strong>Daftar waiting list</strong>
            <span className="teks-redup">Restoran penuh? Ambil nomor dan pantau giliran dari HP</span>
          </span>
          <Ikon nama="kanan" />
        </Link>
        <Link className="kartu beranda-aksi__item" to="/booking">
          <span className="beranda-aksi__ikon">
            <Ikon nama="kalender" />
          </span>
          <span className="beranda-aksi__teks">
            <strong>Booking tempat</strong>
            <span className="teks-redup">Datang di hari kerja? Pilih tanggal dan jam, tanpa DP</span>
          </span>
          <Ikon nama="kanan" />
        </Link>
        <Link className="kartu beranda-aksi__item" to="/menu">
          <span className="beranda-aksi__ikon">
            <Ikon nama="garpu" />
          </span>
          <span className="beranda-aksi__teks">
            <strong>Lihat menu</strong>
            <span className="teks-redup">Harga dan menu yang tersedia hari ini</span>
          </span>
          <Ikon nama="kanan" />
        </Link>
      </nav>

      {info && (
        <section className="kartu beranda-info" aria-labelledby="judul-info">
          <h2 id="judul-info" className="beranda-info__judul">
            Info restoran
          </h2>
          <dl>
            <div>
              <dt>Alamat</dt>
              <dd>
                {info.alamat}
                <a className="tautan" href={linkPeta(info.alamat)} target="_blank" rel="noopener noreferrer">
                  Buka peta
                </a>
              </dd>
            </div>
            <div>
              <dt>Fasilitas</dt>
              <dd className="beranda-info__fasilitas">
                {info.fasilitas.map((f) => (
                  <span key={f} className="tag">
                    {f}
                  </span>
                ))}
              </dd>
            </div>
            <div>
              <dt>Booking meja</dt>
              <dd>
                {info.booking.hari}, paling lambat {info.booking.min_jam_sebelum} jam sebelumnya. Toleransi telat{" "}
                {info.booking.toleransi_telat_menit} menit.
              </dd>
            </div>
          </dl>
          <a className="tombol tombol--garis tombol--penuh" href={linkWa(info.wa)} target="_blank" rel="noopener noreferrer">
            <Ikon nama="pesan" />
            Hubungi lewat WhatsApp
          </a>
        </section>
      )}

      <p className="beranda-staf">
        <Link className="tautan tautan--netral" to="/login">
          <Ikon nama="pengguna" ukuran={16} />
          Masuk sebagai staf
        </Link>
      </p>
    </KerangkaPelanggan>
  );
}
