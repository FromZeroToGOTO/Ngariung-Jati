import { useState } from "react";
import Dialog from "./Dialog";

/**
 * Pengganti window.confirm: judul, akibat aksinya, lalu tombol batal dan tombol aksi
 * (merah bila merusak). onSetuju boleh async; tombol menampilkan spinner sampai selesai.
 */
export default function DialogKonfirmasi({ judul, pesan, labelSetuju, bahaya = false, onSetuju, onTutup }) {
  const [sedang, setSedang] = useState(false);

  async function setuju() {
    setSedang(true);
    try {
      await onSetuju();
    } finally {
      setSedang(false);
    }
  }

  return (
    <Dialog
      judul={judul}
      onTutup={sedang ? () => {} : onTutup}
      lebar="420px"
      kaki={
        <div className="dialog__tombol">
          <button type="button" className="tombol tombol--garis" onClick={onTutup} disabled={sedang}>
            Batal
          </button>
          <button
            type="button"
            className={`tombol ${bahaya ? "tombol--bahaya" : "tombol--utama"}`}
            onClick={setuju}
            disabled={sedang}
          >
            {sedang && <span className="spinner" aria-hidden="true" />}
            {labelSetuju}
          </button>
        </div>
      }
    >
      <p>{pesan}</p>
    </Dialog>
  );
}
