import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { api, getErrorMessage } from "../lib/api";
import { ambilAksesMeja, hapusAksesMeja, simpanAksesMeja, simpanQrMeja } from "../lib/keranjang";
import "./HalamanScanMeja.css";

// Tujuan QR di meja (/m/:qr_token): GET /public/tables/:qr_token, lalu PIN kunjungan (POST .../access).
// QR meja permanen, jadi token kunjungan hanya didapat lewat PIN yang disampaikan penerima tamu (K3, 30 Nov).
// Meja belum dibuka -> minta hubungi pelayan. HP yang sudah membuka kunjungan yang masih berjalan langsung masuk.

export default function HalamanScanMeja() {
  const { qrToken } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null); // jawaban GET /public/tables/:qr_token
  const [galat, setGalat] = useState("");
  const [tidakDikenal, setTidakDikenal] = useState(false);
  const [memuat, setMemuat] = useState(true);
  const [pin, setPin] = useState("");
  const [galatPin, setGalatPin] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);

  const periksa = useCallback(async () => {
    setMemuat(true);
    try {
      // Sudah pernah memasukkan PIN di HP ini untuk kunjungan yang masih berjalan: langsung masuk
      const tersimpan = ambilAksesMeja(qrToken);
      if (tersimpan) {
        const sesi = await api
          .get(`/public/sessions/${encodeURIComponent(tersimpan)}`)
          .then((r) => r.data.data)
          .catch(() => null);
        if (sesi?.status === "aktif") {
          simpanQrMeja(tersimpan, qrToken); // pulihkan izin memesan bila pasangannya sudah terhapus
          navigate(`/kunjungan/${tersimpan}`, { replace: true });
          return;
        }
        hapusAksesMeja(qrToken); // kunjungan lama sudah selesai: grup baru butuh PIN baru
      }
      const { data: res } = await api.get(`/public/tables/${encodeURIComponent(qrToken)}`);
      setData(res.data);
      setGalat("");
    } catch (error) {
      if (error.response?.status === 404) setTidakDikenal(true);
      else setGalat(getErrorMessage(error));
    } finally {
      setMemuat(false);
    }
  }, [qrToken, navigate]);

  useEffect(() => {
    const pertama = setTimeout(() => void periksa(), 0);
    return () => clearTimeout(pertama);
  }, [periksa]);

  async function kirimPin(e) {
    e.preventDefault();
    if (!/^\d{4}$/.test(pin)) {
      setGalatPin("PIN harus 4 angka");
      return;
    }
    setSedangKirim(true);
    setGalatPin("");
    try {
      const { data: res } = await api.post(`/public/tables/${encodeURIComponent(qrToken)}/access`, { pin });
      const { kunjungan } = res.data;
      simpanQrMeja(kunjungan.token, qrToken); // HP ini boleh memesan untuk kunjungan ini
      simpanAksesMeja(qrToken, kunjungan.token);
      navigate(kunjungan.link_kunjungan, { replace: true });
    } catch (error) {
      setPin("");
      setSedangKirim(false);
      // 409: meja keburu ditutup (kunjungan selesai) -> tampilkan keadaan terbaru. Selain itu: PIN salah (403),
      // terlalu sering mencoba (429), atau bentuk PIN salah (400)
      if (error.response?.status === 409) await periksa();
      else setGalatPin(getErrorMessage(error));
    }
  }

  const judul = tidakDikenal ? "QR tidak dikenali" : "Selamat datang";
  return (
    <KerangkaPelanggan
      label={data ? `Meja ${data.meja.nomor}` : "Meja"}
      judul={judul}
      foto={FOTO_SAUNG}
      tengah
      kembali="/"
      kembaliRiwayat={false}
    >
      {/* Data kosong juga saat sedang berpindah ke halaman kunjungan (HP ini sudah membuka kunjungannya) */}
      {!data && !tidakDikenal && !galat ? (
        <p className="memeriksa" role="status">
          <span className="spinner" aria-hidden="true" />
          Membuka meja
        </p>
      ) : tidakDikenal ? (
        <div className="kartu pelanggan-kosong">
          <p className="pelanggan-kosong__judul">QR meja tidak dikenali</p>
          <p className="teks-redup">Pastikan kamu memindai QR yang tertempel di meja, atau minta bantuan pelayan.</p>
          <Link className="tombol tombol--garis" to="/menu">
            Lihat menu
          </Link>
        </div>
      ) : galat ? (
        <div className="pesan-error dasbor__galat" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
          <button type="button" className="tautan" onClick={() => void periksa()}>
            Coba lagi
          </button>
        </div>
      ) : data.kunjungan_aktif ? (
        <form className="kartu pelanggan-kosong pin-meja" onSubmit={kirimPin} noValidate>
          <p className="pelanggan-kosong__judul">Masukkan PIN meja {data.meja.nomor}</p>
          <p className="teks-redup">PIN 4 angka diberikan pelayan saat kamu didudukkan. Cukup sekali di HP ini.</p>
          <div className="field">
            <label className="field__label" htmlFor="pin-meja">
              PIN meja
            </label>
            <input
              id="pin-meja"
              className="pin-meja__isian angka"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, "").slice(0, 4));
                setGalatPin("");
              }}
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              maxLength={4}
              placeholder="••••"
              autoFocus
              disabled={sedangKirim}
              aria-invalid={Boolean(galatPin)}
              aria-describedby={galatPin ? "pin-galat" : undefined}
            />
            {galatPin && (
              <p id="pin-galat" className="field__error" role="alert">
                {galatPin}
              </p>
            )}
          </div>
          <div className="aksi-pelanggan">
            <button type="submit" className="tombol tombol--utama" disabled={sedangKirim || pin.length !== 4}>
              {sedangKirim && <span className="spinner" aria-hidden="true" />}
              Buka meja
            </button>
            <Link className="tombol tombol--garis" to="/menu">
              Lihat menu
            </Link>
          </div>
        </form>
      ) : (
        <div className="kartu pelanggan-kosong">
          <p className="pelanggan-kosong__judul">Meja {data.meja.nomor} belum dibuka</p>
          <p className="teks-redup">{data.pesan} Setelah dibuka, scan QR ini lagi atau tekan tombol di bawah.</p>
          <div className="aksi-pelanggan">
            <button type="button" className="tombol tombol--utama" onClick={() => void periksa()} disabled={memuat}>
              {memuat && <span className="spinner" aria-hidden="true" />}
              Coba lagi
            </button>
            <Link className="tombol tombol--garis" to="/menu">
              Lihat menu
            </Link>
          </div>
        </div>
      )}
    </KerangkaPelanggan>
  );
}
