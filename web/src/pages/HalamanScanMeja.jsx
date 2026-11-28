import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { api, getErrorMessage } from "../lib/api";
import { simpanQrMeja } from "../lib/keranjang";

// Tujuan QR di meja (/m/:qr_token): GET /public/tables/:qr_token.
// Meja sudah dibuka penerima tamu -> langsung ke halaman kunjungan. Belum -> minta hubungi pelayan.

export default function HalamanScanMeja() {
  const { qrToken } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [tidakDikenal, setTidakDikenal] = useState(false);
  const [memuat, setMemuat] = useState(true);

  const periksa = useCallback(async () => {
    setMemuat(true);
    try {
      const { data: res } = await api.get(`/public/tables/${encodeURIComponent(qrToken)}`);
      const { kunjungan } = res.data;
      if (kunjungan) {
        simpanQrMeja(kunjungan.token, qrToken);
        navigate(kunjungan.link_kunjungan, { replace: true });
        return;
      }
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

  const judul = tidakDikenal ? "QR tidak dikenali" : "Selamat datang";
  return (
    <KerangkaPelanggan label={data ? `Meja ${data.meja.nomor}` : "Meja"} judul={judul} foto={FOTO_SAUNG} tengah>
      {/* Data kosong juga saat sedang berpindah ke halaman kunjungan (meja sudah dibuka) */}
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
