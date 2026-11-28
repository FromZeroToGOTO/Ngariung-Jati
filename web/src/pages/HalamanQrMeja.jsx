import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Kosong } from "../components/DasborStaf";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import MarkSumping from "../components/MarkSumping";
import { api, getErrorMessage } from "../lib/api";
import "./HalamanQrMeja.css";

// Cetak QR unik setiap meja (FR-TBL-02), manager. GET /tables/qr -> url <WEB_PUBLIC_URL>/m/<qr_token>.
// QR dibuat di browser sebagai SVG (tajam saat dicetak). Satu kartu = satu stiker meja.

const LABEL_AREA = { indoor: "Indoor", saung: "Saung" };

/** Link QR yang menunjuk ke laptop sendiri tidak bisa dibuka dari HP pelanggan */
const keLaptopSendiri = (url) => /^https?:\/\/(localhost|127\.|\[::1\])/.test(url);

async function buatGambarQr(url) {
  const svg = await QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 0, color: { dark: "#2b1a12" } });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export default function HalamanQrMeja() {
  const [meja, setMeja] = useState(null); // [{ nomor, area, kapasitas, url, gambar }]
  const [galat, setGalat] = useState("");

  useEffect(() => {
    let batal = false;
    api
      .get("/tables/qr")
      .then(async ({ data }) => {
        const items = await Promise.all(
          data.data.items.map(async (m) => ({ ...m, gambar: await buatGambarQr(m.url) })),
        );
        if (!batal) setMeja(items);
      })
      .catch((error) => {
        if (!batal) setGalat(getErrorMessage(error));
      });
    return () => {
      batal = true;
    };
  }, []);

  const alamatLokal = meja?.some((m) => keLaptopSendiri(m.url));

  return (
    <KerangkaStaf
      judul="QR meja"
      keterangan={meja ? `${meja.length} meja aktif · satu kartu untuk satu meja` : "Memuat"}
      aksi={
        <button type="button" className="tombol tombol--utama" onClick={() => window.print()} disabled={!meja?.length}>
          <Ikon nama="cetak" />
          Cetak
        </button>
      }
    >
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      {alamatLokal && (
        <p className="qr-peringatan" role="note">
          <Ikon nama="peringatan" />
          <span>
            Link QR masih menunjuk ke <strong>{new URL(meja[0].url).origin}</strong>, jadi tidak bisa dibuka dari HP pelanggan.
            Isi <code>WEB_PUBLIC_URL</code> di backend dengan alamat yang bisa dijangkau HP (alamat server, atau IP laptop di
            Wi-Fi yang sama), lalu muat ulang halaman ini sebelum mencetak.
          </span>
        </p>
      )}

      {meja === null && !galat ? (
        <div className="qr-grid" aria-busy="true" aria-label="Memuat QR meja">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="kerangka-muat" style={{ height: 320, borderRadius: 20 }} />
          ))}
        </div>
      ) : meja?.length === 0 ? (
        <Kosong judul="Belum ada meja aktif" />
      ) : (
        <div className="qr-grid">
          {meja?.map((m) => (
            <article key={m.nomor} className="qr-kartu" aria-label={`QR meja ${m.nomor}`}>
              <header className="qr-kartu__kepala">
                <MarkSumping ukuran={28} />
                <span className="qr-kartu__merek">
                  sumping<span>.ai</span>
                </span>
              </header>
              <img className="qr-kartu__gambar" src={m.gambar} alt={`QR untuk memesan dari meja ${m.nomor}`} />
              <p className="qr-kartu__nomor">{m.nomor}</p>
              <p className="qr-kartu__ajak">Scan untuk lihat menu, pesan, dan bayar</p>
              <p className="qr-kartu__meta">
                {LABEL_AREA[m.area] ?? m.area} · {m.kapasitas} kursi
              </p>
            </article>
          ))}
        </div>
      )}
    </KerangkaStaf>
  );
}
