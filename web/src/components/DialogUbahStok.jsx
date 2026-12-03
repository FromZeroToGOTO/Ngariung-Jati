import { useState } from "react";
import { getErrorMessage } from "../lib/api";
import { namaUkuran } from "../lib/stok";
import Dialog from "./Dialog";
import "./DialogBatalPesanan.css";
import Ikon from "./Ikon";
import InputAngka from "./InputAngka";

// Tambah / kurangi / habiskan stok satu ukuran menu (dapur, manager). PATCH /stock/:id.
// Kurangi dan habiskan wajib beralasan (mis. "Dagingnya busuk"); kurangi tidak boleh melebihi sisa.

const TEKS = {
  tambah: { judul: "Tambah stok", tombol: "Tambah", alasanWajib: false, contoh: "Mis. kiriman ikan sore" },
  kurangi: { judul: "Kurangi stok", tombol: "Kurangi", alasanWajib: true, contoh: "Mis. salah hitung pagi" },
  habiskan: { judul: "Habiskan stok", tombol: "Habiskan", alasanWajib: true, contoh: "Mis. dagingnya busuk" },
};
const ALASAN_CEPAT = {
  tambah: [],
  kurangi: ["Salah hitung", "Rusak", "Dipakai karyawan"],
  habiskan: ["Busuk / tidak segar", "Rusak", "Salah hitung"],
};
const MAKS = 1000;

export default function DialogUbahStok({ item, aksi, onKirim, onTutup }) {
  const teks = TEKS[aksi];
  const maks = aksi === "kurangi" ? Math.max(1, item.stok) : MAKS;
  const [jumlah, setJumlah] = useState(1);
  const [alasan, setAlasan] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");

  const pakaiJumlah = aksi !== "habiskan";
  const sisaBaru = aksi === "tambah" ? item.stok + jumlah : aksi === "kurangi" ? item.stok - jumlah : 0;
  const valid = (!teks.alasanWajib || alasan.trim().length >= 3) && (aksi !== "kurangi" || jumlah <= item.stok);

  async function kirim() {
    setSedangKirim(true);
    setGalat("");
    try {
      await onKirim({ aksi, ...(pakaiJumlah && { jumlah }), alasan: alasan.trim() || undefined });
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  return (
    <Dialog
      judul={`${teks.judul}: ${namaUkuran(item)}`}
      keterangan={`Sisa sekarang ${item.stok} porsi${aksi === "habiskan" ? ". Stok langsung jadi 0 dan menu ini tidak bisa dipesan." : ""}`}
      onTutup={onTutup}
      kaki={
        <div className="dialog__tombol">
          <button type="button" className="tombol tombol--garis tombol--besar" onClick={onTutup}>
            Batal
          </button>
          <button
            type="button"
            className={`tombol tombol--besar ${aksi === "tambah" ? "tombol--utama" : "tombol--bahaya"}`}
            onClick={() => void kirim()}
            disabled={!valid || sedangKirim}
          >
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            {teks.tombol}
          </button>
        </div>
      }
    >
      {pakaiJumlah && (
        <div className="field">
          <label className="field__label" htmlFor="jumlah-stok">
            Jumlah porsi
          </label>
          <InputAngka id="jumlah-stok" nilai={jumlah} min={1} maks={maks} onUbah={setJumlah} label="Jumlah porsi" />
          <p className="teks-redup angka">Sisa setelahnya: {sisaBaru} porsi</p>
        </div>
      )}

      {ALASAN_CEPAT[aksi].length > 0 && (
        <div className="alasan-cepat" role="group" aria-label="Alasan cepat">
          {ALASAN_CEPAT[aksi].map((a) => (
            <button key={a} type="button" className="pil-alasan" aria-pressed={alasan === a} onClick={() => setAlasan(a)}>
              {a}
            </button>
          ))}
        </div>
      )}
      <div className="field">
        <label className="field__label" htmlFor="alasan-stok">
          Alasan {teks.alasanWajib ? "" : <span className="teks-redup">(opsional)</span>}
        </label>
        <input
          id="alasan-stok"
          value={alasan}
          maxLength={200}
          onChange={(e) => setAlasan(e.target.value)}
          placeholder={teks.contoh}
          autoComplete="off"
        />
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
