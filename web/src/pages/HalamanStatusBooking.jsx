import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, getErrorMessage } from "../lib/api";
import { formatJamWib } from "../lib/antrean";
import { LABEL_STATUS_BOOKING, formatTanggalPanjang, hapusTokenBooking, tanggalDariWaktu } from "../lib/booking";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import "./HalamanAntreanPelanggan.css";
import "./HalamanBooking.css";

// Halaman booking pelanggan (/booking/:token): GET /public/bookings/:token, batalkan lewat PATCH .../cancel
const PESAN_STATUS = {
  aktif: "Tunjukkan kode ini ke penerima tamu saat datang. Tanpa DP.",
  hadir: "Kamu sudah datang. Selamat menikmati!",
  batal_otomatis: "Booking dibatalkan otomatis karena terlambat lebih dari 15 menit dari jam booking.",
  dibatalkan: "Booking ini sudah dibatalkan.",
};

export default function HalamanStatusBooking() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [tidakDitemukan, setTidakDitemukan] = useState(false);
  const [konfirmasiBatal, setKonfirmasiBatal] = useState(false);
  const [sedangBatal, setSedangBatal] = useState(false);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get(`/public/bookings/${token}`);
      setData(res.data);
      setGalat("");
      if (res.data.status !== "aktif") hapusTokenBooking();
    } catch (error) {
      if (error.response?.status === 404) setTidakDitemukan(true);
      else setGalat(getErrorMessage(error));
    }
  }, [token]);

  useEffect(() => {
    const pertama = setTimeout(() => void muat(), 0);
    return () => clearTimeout(pertama);
  }, [muat]);

  async function batalkan() {
    setSedangBatal(true);
    try {
      const { data: res } = await api.patch(`/public/bookings/${token}/cancel`);
      setData(res.data);
      hapusTokenBooking();
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setSedangBatal(false);
      setKonfirmasiBatal(false);
    }
  }

  if (tidakDitemukan) {
    return (
      <KerangkaPelanggan judul="Booking" judulTab="Booking tidak ditemukan">
        <div className="kartu antrean-p__tengah">
          <p className="antrean-p__besar">Booking tidak ditemukan</p>
          <p className="teks-redup">Tautan mungkin salah. Coba buka lagi dari pesan konfirmasi booking.</p>
          <Link className="tombol tombol--utama" to="/booking">
            Buat booking baru
          </Link>
        </div>
      </KerangkaPelanggan>
    );
  }

  if (!data) {
    return (
      <KerangkaPelanggan judul="Booking">
        <div className="kartu antrean-p__tengah">
          {galat ? <p className="pesan-error">{galat}</p> : <p className="teks-redup">Memuat booking...</p>}
        </div>
      </KerangkaPelanggan>
    );
  }

  const tanggal = tanggalDariWaktu(data.waktu_booking);

  return (
    <KerangkaPelanggan judul="Booking" judulTab={`Booking ${data.kode}`}>
      {/* Karcis booking: kode di atas, rincian di bawah garis sobekan */}
      <section className={`karcis antrean-p__tiket antrean-p__tiket--${data.status === "aktif" ? "menunggu" : "batal"}`}>
        <p className="karcis__label">Kode booking</p>
        <p className="antrean-p__nomor nomor-antrean booking__kode">{data.kode}</p>
        <p className="antrean-p__siapa">
          {data.nama} · {data.jumlah_orang} orang
        </p>
        <div className="karcis__sobek" aria-hidden="true" />
        <dl className="antrean-p__rincian booking__rincian">
          <div>
            <dt>Tanggal</dt>
            <dd>{formatTanggalPanjang(tanggal)}</dd>
          </div>
          <div>
            <dt>Jam datang</dt>
            <dd>{formatJamWib(data.waktu_booking)}</dd>
          </div>
          <div>
            <dt>Paling lambat</dt>
            <dd>{formatJamWib(data.batas_hadir)}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{LABEL_STATUS_BOOKING[data.status] ?? data.status}</dd>
          </div>
          {data.catatan && (
            <div>
              <dt>Catatan</dt>
              <dd>{data.catatan}</dd>
            </div>
          )}
        </dl>
        <p className={`booking__pesan booking__pesan--${data.status}`}>{PESAN_STATUS[data.status]}</p>
      </section>

      {galat && (
        <p className="pesan-error" role="alert">
          {galat}
        </p>
      )}

      <div className="kartu antrean-p__aksi">
        {data.bisa_dibatalkan &&
          (konfirmasiBatal ? (
            <>
              <p>Yakin batalkan booking {data.kode}? Kuota untuk tanggal itu akan dilepas.</p>
              <div className="antrean-p__baris-tombol">
                <button type="button" className="tombol tombol--utama" onClick={batalkan} disabled={sedangBatal}>
                  {sedangBatal ? "Membatalkan..." : "Ya, batalkan"}
                </button>
                <button type="button" className="tombol tombol--garis" onClick={() => setKonfirmasiBatal(false)}>
                  Tidak
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="tombol tombol--lembut" onClick={() => setKonfirmasiBatal(true)}>
              Batalkan booking
            </button>
          ))}
        {!data.bisa_dibatalkan && data.status !== "hadir" && (
          <Link className="tombol tombol--utama" to="/booking">
            Buat booking baru
          </Link>
        )}
        {data.link_wa_outlet && (
          <a className="tombol tombol--garis" href={data.link_wa_outlet} target="_blank" rel="noreferrer">
            Hubungi restoran (WhatsApp)
          </a>
        )}
      </div>
    </KerangkaPelanggan>
  );
}
