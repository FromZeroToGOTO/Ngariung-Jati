import { useState } from "react";
import { getErrorMessage } from "../lib/api";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import "./DialogBatalPesanan.css";

// 1 Des: staf boleh menghapus menu sampai disajikan, jadi ada alasan untuk menu yang tidak sampai atau salah antar
const ALASAN_CEPAT = ["Habis", "Tidak sampai ke meja", "Salah antar", "Salah pesan", "Pelanggan tidak jadi"];

export const namaMenuPesanan = (i) => (i.nama_varian === "Reguler" ? i.nama_menu : `${i.nama_menu} (${i.nama_varian})`);

/**
 * Konfirmasi batal pesanan (item kosong) atau batal satu menu, dengan alasan (3-200 huruf, kontrak G).
 * Dipakai Kitchen Display, waiters, dan kasir. onKirim(alasan, kembalikanStok) boleh melempar error; pesannya tampil
 * di dialog. `pakaiStok` = tampilkan centang "Kembalikan ke stok" (false untuk pre-order, yang belum mengurangi stok).
 */
export default function DialogBatalPesanan({ meja, item, onTutup, onKirim, pakaiStok = true }) {
  const [alasan, setAlasan] = useState(item ? "Habis" : "");
  // Stok kembali kecuali alasannya "Habis" (menunya memang tidak ada, jadi stok tidak boleh bertambah). Bisa diubah
  const [kembalikanStok, setKembalikanStok] = useState(!item);
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");

  async function kirim() {
    setSedangKirim(true);
    setGalat("");
    try {
      await onKirim(alasan.trim(), pakaiStok ? kembalikanStok : undefined);
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  const valid = alasan.trim().length >= 3;
  return (
    <Dialog
      judul={item ? `Batalkan ${namaMenuPesanan(item)}?` : `Batalkan pesanan meja ${meja.join(" + ")}?`}
      keterangan={
        item
          ? "Menu ini tidak masuk tagihan, menu lain tetap. Waiters mendapat tugas memberi tahu meja."
          : "Semua menu di pesanan ini tidak masuk tagihan."
      }
      onTutup={onTutup}
      kaki={
        <div className="dialog__tombol">
          <button type="button" className="tombol tombol--garis tombol--besar" onClick={onTutup}>
            Kembali
          </button>
          <button type="button" className="tombol tombol--bahaya tombol--besar" onClick={() => void kirim()} disabled={!valid || sedangKirim}>
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            Batalkan
          </button>
        </div>
      }
    >
      <div className="alasan-cepat" role="group" aria-label="Alasan cepat">
        {ALASAN_CEPAT.map((a) => (
          <button
            key={a}
            type="button"
            className="pil-alasan"
            aria-pressed={alasan === a}
            onClick={() => {
              setAlasan(a);
              setKembalikanStok(a !== "Habis");
            }}
          >
            {a}
          </button>
        ))}
      </div>
      <div className="field">
        <label className="field__label" htmlFor="alasan-batal">
          Alasan
        </label>
        <input id="alasan-batal" value={alasan} maxLength={200} onChange={(e) => setAlasan(e.target.value)} autoComplete="off" />
      </div>
      {pakaiStok && (
        <label className="kembalikan-stok">
          <input type="checkbox" checked={kembalikanStok} onChange={(e) => setKembalikanStok(e.target.checked)} />
          <span>
            <strong>Kembalikan ke stok</strong>
            <small>
              Untuk menu yang dihitung stoknya. Lepas centang kalau makanannya tidak bisa diberikan ke tamu lain atau
              menunya memang habis.
            </small>
          </span>
        </label>
      )}
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}
    </Dialog>
  );
}
