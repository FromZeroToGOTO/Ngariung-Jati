import { useState } from "react";
import { getErrorMessage } from "../lib/api";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import "./DialogBatalPesanan.css";

const ALASAN_CEPAT = ["Habis", "Pelanggan tidak jadi", "Salah pesan"];

export const namaMenuPesanan = (i) => (i.nama_varian === "Reguler" ? i.nama_menu : `${i.nama_menu} (${i.nama_varian})`);

/**
 * Konfirmasi batal pesanan (item kosong) atau batal satu menu, dengan alasan (3-200 huruf, kontrak G).
 * Dipakai Kitchen Display dan waiters. onKirim(alasan) boleh melempar error; pesannya tampil di dialog.
 */
export default function DialogBatalPesanan({ meja, item, onTutup, onKirim }) {
  const [alasan, setAlasan] = useState(item ? "Habis" : "");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");

  async function kirim() {
    setSedangKirim(true);
    setGalat("");
    try {
      await onKirim(alasan.trim());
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
          ? "Menu lain di pesanan ini tetap dimasak. Waiters mendapat tugas memberi tahu meja."
          : "Semua menu di pesanan ini tidak dimasak dan tidak masuk tagihan."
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
          <button key={a} type="button" className="pil-alasan" aria-pressed={alasan === a} onClick={() => setAlasan(a)}>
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
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}
    </Dialog>
  );
}
