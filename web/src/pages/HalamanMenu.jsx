import { useCallback, useEffect, useState } from "react";
import { AlatMenu, DaftarMenu, useSaringMenu } from "../components/KatalogMenu";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { api, getErrorMessage } from "../lib/api";
import { terapkanKetersediaan } from "../lib/menu";
import { buatSoketPelanggan } from "../lib/socket";

// Menu digital untuk pelanggan (tanpa login): GET /public/menu + real-time menu:ketersediaan (room "menu").
// Hanya melihat; memesan dilakukan dari QR di meja. Tombol "Lihat menu" asisten membuka halaman ini.

function PanduanMenu() {
  return (
    <ul className="langkah">
      <li>
        <span className="langkah__no">
          <Ikon nama="garpu" ukuran={14} />
        </span>
        <p>
          Harga dalam rupiah
          <small>Menu bertanda Habis sedang tidak tersedia hari ini</small>
        </p>
      </li>
      <li>
        <span className="langkah__no">
          <Ikon nama="qr" ukuran={14} />
        </span>
        <p>
          Sudah duduk?
          <small>Scan QR di meja untuk memesan langsung ke dapur</small>
        </p>
      </li>
    </ul>
  );
}

export default function HalamanMenu() {
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const saring = useSaringMenu(data);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/public/menu");
      setData(res.data);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  // Tanda "Habis" diperbarui tanpa refresh. Setiap (kembali) tersambung, menu diambil ulang (REST = sumber kebenaran)
  useEffect(() => {
    const socket = buatSoketPelanggan();
    socket.on("connect", () => {
      socket.emit("join", { tipe: "menu" });
      void muat();
    });
    socket.on("menu:ketersediaan", (kabar) => setData((lama) => terapkanKetersediaan(lama, kabar)));
    socket.connect();
    const pertama = setTimeout(() => void muat(), 0);
    return () => {
      clearTimeout(pertama);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [muat]);

  return (
    <KerangkaPelanggan label="Menu" judul="Menu hari ini" foto={FOTO_SAUNG} samping={<PanduanMenu />} kembali="/">
      <AlatMenu data={data} saring={saring} />
      {galat && (
        <div className="pesan-error dasbor__galat" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
          <button type="button" className="tautan" onClick={() => void muat()}>
            Coba lagi
          </button>
        </div>
      )}
      {!(galat && data === null) && <DaftarMenu tampil={saring.tampil} saring={saring} />}
    </KerangkaPelanggan>
  );
}
