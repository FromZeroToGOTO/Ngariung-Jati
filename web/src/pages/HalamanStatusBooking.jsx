import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import DialogKonfirmasi from "../components/DialogKonfirmasi";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { api, getErrorMessage } from "../lib/api";
import { formatJamWib } from "../lib/antrean";
import {
  LABEL_STATUS_BOOKING,
  ambilTokenBooking,
  formatJam,
  hapusTokenBooking,
  tanggalPanjang,
  tanggalSedang,
} from "../lib/booking";
import "./HalamanAntreanPelanggan.css";
import "./HalamanBooking.css";

// Halaman booking pelanggan (/booking/:token): GET /public/bookings/:token, batal lewat PATCH .../cancel.
// Status booking jarang berubah (datang, dibatalkan staf, batal otomatis), jadi cukup diambil ulang tiap menit
// dan saat halaman dibuka lagi; tidak memakai real-time.

const AMBIL_ULANG_MS = 60_000;
const KELAS_STATUS = { aktif: "tag--aksen", hadir: "tag--hijau", batal_otomatis: "tag--redup", dibatalkan: "tag--redup" };

export default function HalamanStatusBooking() {
  const { token } = useParams();
  const { state } = useLocation();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [tidakDitemukan, setTidakDitemukan] = useState(false);
  const [konfirmasiBatal, setKonfirmasiBatal] = useState(false);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get(`/public/bookings/${token}`);
      setData(res.data);
      setGalat("");
      // Booking yang sudah selesai tidak perlu dipintas lagi dari halaman /booking
      if (res.data.status !== "aktif" && ambilTokenBooking() === token) hapusTokenBooking();
    } catch (error) {
      if (error.response?.status === 404) setTidakDitemukan(true);
      else setGalat(getErrorMessage(error));
    }
  }, [token]);

  useEffect(() => {
    const pertama = setTimeout(() => void muat(), 0);
    const pewaktu = setInterval(() => void muat(), AMBIL_ULANG_MS);
    const saatTerlihat = () => {
      if (document.visibilityState === "visible") void muat();
    };
    document.addEventListener("visibilitychange", saatTerlihat);
    return () => {
      clearTimeout(pertama);
      clearInterval(pewaktu);
      document.removeEventListener("visibilitychange", saatTerlihat);
    };
  }, [muat]);

  async function batalkan() {
    try {
      await api.patch(`/public/bookings/${token}/cancel`);
      await muat();
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setKonfirmasiBatal(false);
    }
  }

  if (tidakDitemukan) {
    return (
      <KerangkaPelanggan
        label="Booking tempat"
        judul="Booking kamu"
        foto={FOTO_SAUNG}
        kembali="/"
        kembaliRiwayat={false}
      >
        <div className="kartu pelanggan-kosong">
          <p className="pelanggan-kosong__judul">Booking tidak ditemukan</p>
          <p className="teks-redup">Tautan mungkin salah atau tidak lengkap</p>
          <Link className="tombol tombol--utama" to="/booking">
            Booking baru
          </Link>
        </div>
      </KerangkaPelanggan>
    );
  }

  if (!data) {
    return (
      <KerangkaPelanggan
        label="Booking tempat"
        judul="Booking kamu"
        foto={FOTO_SAUNG}
        kembali="/"
        kembaliRiwayat={false}
      >
        {galat ? (
          <p className="pesan-error" role="alert">
            <Ikon nama="peringatan" />
            <span>{galat}</span>
          </p>
        ) : (
          <div className="tiket" aria-busy="true" aria-label="Memuat booking">
            <div className="tiket__atas">
              <span className="kerangka-muat" style={{ width: 96, height: 16 }} />
              <span className="kerangka-muat" style={{ width: 200, height: 48, marginTop: 12 }} />
              <span className="kerangka-muat" style={{ width: 140, height: 16, marginTop: 12 }} />
            </div>
          </div>
        )}
      </KerangkaPelanggan>
    );
  }

  return (
    <KerangkaPelanggan kembali="/" kembaliRiwayat={false} label="Booking tempat" judul="Booking kamu" foto={FOTO_SAUNG}>
      {state?.baru && data.status === "aktif" && (
        <p className="booking-berhasil muncul" role="status">
          <Ikon nama="centang" />
          <span>
            Booking tercatat. Simpan kode booking ini (catat atau screenshot): kamu bisa membuka booking ini lagi kapan
            saja lewat menu Cek booking di beranda, dengan kode dan nomor HP-mu.
          </span>
        </p>
      )}

      <section className={`tiket tiket--booking tiket--${data.status} muncul`} aria-labelledby="judul-tiket">
        <div className="tiket__atas">
          <div className="tiket__baris">
            <p id="judul-tiket" className="teks-redup">
              Kode booking
            </p>
            <span className={`tag ${KELAS_STATUS[data.status] ?? ""}`}>{LABEL_STATUS_BOOKING[data.status]}</span>
          </div>
          <p className="tiket__nomor tiket__nomor--kode">{data.kode}</p>
          <p className="tiket__siapa">
            {data.nama} · <span className="angka">{data.jumlah_orang}</span> orang
          </p>
        </div>
        <div className="tiket__sobek" aria-hidden="true" />
        <div className="tiket__bawah">
          <IsiBooking data={data} />
        </div>
      </section>

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      <div className="aksi-pelanggan">
        <a className="tombol tombol--garis" href={data.link_wa_outlet} target="_blank" rel="noreferrer">
          <Ikon nama="pesan" />
          Hubungi restoran
        </a>
        {data.bisa_dibatalkan ? (
          <button type="button" className="tombol tombol--hantu" onClick={() => setKonfirmasiBatal(true)}>
            Batalkan booking
          </button>
        ) : (
          <Link className="tombol tombol--hantu" to="/">
            Ke beranda
          </Link>
        )}
      </div>

      {konfirmasiBatal && (
        <DialogKonfirmasi
          judul="Batalkan booking?"
          pesan={`Booking ${data.kode} untuk ${tanggalSedang(data.tanggal)} pukul ${formatJam(data.jam)} akan dibatalkan dan tempatnya dilepas untuk tamu lain.`}
          labelSetuju="Ya, batalkan"
          bahaya
          onSetuju={batalkan}
          onTutup={() => setKonfirmasiBatal(false)}
        />
      )}
    </KerangkaPelanggan>
  );
}

function IsiBooking({ data }) {
  const waktu = (
    <div className="booking-waktu">
      <Ikon nama="kalender" ukuran={22} />
      <div>
        <p className="booking-waktu__tanggal">{tanggalPanjang(data.tanggal)}</p>
        <p className="booking-waktu__jam angka">Pukul {formatJam(data.jam)} WIB</p>
      </div>
    </div>
  );

  switch (data.status) {
    case "aktif":
      return (
        <div className="status-isi">
          {waktu}
          <p className="status-estimasi">
            <Ikon nama="jam" />
            <span>
              Datang paling lambat <strong className="angka">{formatJamWib(data.batas_hadir)}</strong>, lewat dari itu
              booking batal otomatis
            </span>
          </p>
          <p className="teks-redup">
            Saat tiba, tunjukkan kode booking ini ke penerima tamu. Simpan kodenya: dengan kode dan nomor HP-mu, booking
            ini bisa dibuka lagi lewat menu <Link to="/booking/cek">Cek booking</Link> di beranda.
          </p>
          {data.catatan && (
            <p className="booking-catatan">
              <span className="teks-redup">Catatan: </span>
              {data.catatan}
            </p>
          )}
        </div>
      );
    case "hadir":
      return (
        <div className="status-isi">
          <h2 className="status-judul">Selamat datang</h2>
          <p className="teks-redup">Terima kasih sudah booking. Selamat menikmati hidangan Sunda kami.</p>
        </div>
      );
    case "batal_otomatis":
      return (
        <div className="status-isi">
          {waktu}
          <h2 className="status-judul">Booking batal otomatis</h2>
          <p className="teks-redup">
            Belum datang sampai pukul {formatJamWib(data.batas_hadir)}. Kalau masih ingin makan di sini, booking lagi
            atau daftar waiting list saat tiba.
          </p>
          <Link className="tombol tombol--utama tombol--penuh" to="/booking">
            Booking lagi
          </Link>
        </div>
      );
    case "dibatalkan":
      return (
        <div className="status-isi">
          {waktu}
          <h2 className="status-judul">Booking dibatalkan</h2>
          <Link className="tombol tombol--utama tombol--penuh" to="/booking">
            Booking lagi
          </Link>
        </div>
      );
    default:
      return null;
  }
}
