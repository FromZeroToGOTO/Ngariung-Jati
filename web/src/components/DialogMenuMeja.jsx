import { useEffect, useState } from "react";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import Dialog from "./Dialog";
import { namaMenuPesanan } from "./DialogBatalPesanan";
import Ikon from "./Ikon";
import "./DialogMenuMeja.css";

/**
 * Daftar menu satu meja yang masih ditagih (GET /orders?dining_session_id=), untuk kasir memilih menu yang dihapus
 * (1 Des: menu tidak sampai ke meja, salah antar). onPilih(pesanan, item) membuka dialog alasan di halaman pemanggil.
 */
export default function DialogMenuMeja({ idKunjungan, meja, onPilih, onTutup }) {
  const [pesanan, setPesanan] = useState(null);
  const [galat, setGalat] = useState("");

  useEffect(() => {
    let batal = false;
    api
      .get("/orders", { params: { dining_session_id: idKunjungan, limit: 100 } })
      .then(({ data }) => !batal && setPesanan(data.data.items.filter((p) => p.status !== "dibatalkan")))
      .catch((error) => !batal && setGalat(getErrorMessage(error)));
    return () => {
      batal = true;
    };
  }, [idKunjungan]);

  const baris = (pesanan ?? []).flatMap((p) => p.items.filter((i) => !i.dibatalkan).map((i) => ({ pesanan: p, item: i })));

  return (
    <Dialog
      judul={`Hapus menu meja ${meja}`}
      keterangan="Pilih menu yang tidak jadi ditagih. Tagihan dibuka ulang dan dihitung lagi setelah menu dihapus."
      onTutup={onTutup}
    >
      {galat ? (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      ) : pesanan === null ? (
        <p className="teks-redup">
          <span className="spinner" aria-hidden="true" /> Memuat menu
        </p>
      ) : baris.length === 0 ? (
        <p className="teks-redup">Tidak ada menu yang bisa dihapus.</p>
      ) : (
        <ul className="menu-meja">
          {baris.map(({ pesanan: p, item }) => (
            <li key={item.id} className="menu-meja__baris">
              <span className="angka">{item.jumlah}×</span>
              <span className="menu-meja__nama">{namaMenuPesanan(item)}</span>
              <span className="angka">{formatRupiah(item.subtotal)}</span>
              <button type="button" className="tombol tombol--garis menu-meja__hapus" onClick={() => onPilih(p, item)}>
                Hapus
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
