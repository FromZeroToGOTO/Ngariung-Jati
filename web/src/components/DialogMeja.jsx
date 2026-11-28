import { useEffect, useRef, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { formatJamWib } from "../lib/antrean";
import { LABEL_STATUS_MEJA, LABEL_TAGIHAN, durasiMenit } from "../lib/meja";
import "./DialogDudukkan.css";

/**
 * Jendela satu meja di halaman meja. Aksinya mengikuti status meja:
 *   kosong            -> dudukkan tamu di sini (DialogDudukkan) / tandai perlu dibersihkan
 *   terisi            -> tamu selesai: PATCH /sessions/:id/finish (semua meja gabungannya ikut)
 *   perlu_dibersihkan -> sudah bersih: PATCH /tables/:id/status { status: "kosong" }
 */
export default function DialogMeja({ meja, kunjungan, nomorMeja, sekarang, onTutup, onBerubah, onDudukkan }) {
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");
  const [konfirmasiSelesai, setKonfirmasiSelesai] = useState(false);

  // <dialog> bawaan browser: showModal() memberi latar gelap, mengunci fokus, dan Esc memicu "cancel"
  const refDialog = useRef(null);
  useEffect(() => {
    const dialog = refDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  async function kirim(permintaan) {
    setSedangKirim(true);
    setGalat("");
    try {
      await permintaan();
      onBerubah();
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
      setKonfirmasiSelesai(false);
    }
  }

  const ubahStatus = (status) => kirim(() => api.patch(`/tables/${meja.id}/status`, { status }));
  const selesaikan = () => kirim(() => api.patch(`/sessions/${kunjungan.id}/finish`));

  const daftarMejaKunjungan = kunjungan?.meja.map((m) => m.nomor).join(" + ");
  const mejaUtama = meja.gabung_dengan ? nomorMeja.get(meja.gabung_dengan) : null;

  let isi;
  if (meja.status === "kosong") {
    isi = (
      <>
        <p>Meja ini siap dipakai.</p>
        <button type="button" className="tombol tombol--utama tombol--penuh" onClick={() => onDudukkan(meja)}>
          Dudukkan tamu di sini
        </button>
        <button
          type="button"
          className="tombol tombol--lembut tombol--penuh"
          onClick={() => ubahStatus("perlu_dibersihkan")}
          disabled={sedangKirim}
        >
          {sedangKirim ? "Menyimpan..." : "Tandai perlu dibersihkan"}
        </button>
      </>
    );
  } else if (meja.status === "perlu_dibersihkan") {
    isi = (
      <>
        <p>Tamu sebelumnya sudah selesai. Setelah meja dibersihkan, tandai di sini supaya bisa dipakai lagi.</p>
        <button
          type="button"
          className="tombol tombol--utama tombol--penuh"
          onClick={() => ubahStatus("kosong")}
          disabled={sedangKirim}
        >
          {sedangKirim ? "Menyimpan..." : "Sudah bersih, meja kosong"}
        </button>
      </>
    );
  } else if (!kunjungan) {
    isi = <p className="teks-redup">Data tamu di meja ini sedang dimuat ulang. Tutup lalu ketuk lagi sebentar lagi.</p>;
  } else {
    isi = (
      <>
        {mejaUtama && (
          <p className="dialog__saran">
            Meja ini digabung dengan meja utama <strong>{mejaUtama}</strong>.
          </p>
        )}
        <dl className="meja-rincian">
          <div>
            <dt>Tamu</dt>
            <dd>{kunjungan.jumlah_orang} orang</dd>
          </div>
          <div>
            <dt>Duduk sejak</dt>
            <dd>
              {formatJamWib(kunjungan.waktu_duduk)} ({durasiMenit(kunjungan.waktu_duduk, sekarang)} menit)
            </dd>
          </div>
          <div>
            <dt>Meja</dt>
            <dd>{daftarMejaKunjungan}</dd>
          </div>
          <div>
            <dt>Pesanan</dt>
            <dd>{kunjungan.jumlah_pesanan}</dd>
          </div>
          <div>
            <dt>Tagihan</dt>
            <dd>{LABEL_TAGIHAN[kunjungan.status_tagihan] ?? kunjungan.status_tagihan}</dd>
          </div>
        </dl>

        {konfirmasiSelesai ? (
          <div className="meja-konfirmasi">
            <p>
              Tamu di <strong>{daftarMejaKunjungan}</strong> sudah pulang? Semua mejanya akan ditandai perlu dibersihkan.
            </p>
            <div className="meja-konfirmasi__tombol">
              <button type="button" className="tombol tombol--utama" onClick={selesaikan} disabled={sedangKirim}>
                {sedangKirim ? "Menyimpan..." : "Ya, tamu selesai"}
              </button>
              <button
                type="button"
                className="tombol tombol--garis"
                onClick={() => setKonfirmasiSelesai(false)}
                disabled={sedangKirim}
              >
                Batal
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="tombol tombol--utama tombol--penuh"
            onClick={() => setKonfirmasiSelesai(true)}
          >
            Tamu selesai
          </button>
        )}
      </>
    );
  }

  return (
    // Klik di latar gelap (di luar isi) menutup jendela: target klik = elemen <dialog> itu sendiri
    <dialog
      ref={refDialog}
      className="dialog"
      aria-labelledby="judul-meja"
      onCancel={(e) => {
        e.preventDefault();
        onTutup();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onTutup();
      }}
    >
      <div className="dialog__isi">
        <div className="dialog__kepala">
          <h2 id="judul-meja">
            Meja <span className="nomor-antrean">{meja.nomor}</span>
          </h2>
          <button type="button" className="dialog__tutup" onClick={onTutup} aria-label="Tutup">
            ×
          </button>
        </div>
        <p className="teks-redup">
          {meja.kapasitas} kursi · {meja.area === "saung" ? "Saung" : "Indoor"} · {LABEL_STATUS_MEJA[meja.status]}
        </p>

        {isi}

        {galat && (
          <p className="pesan-error" role="alert">
            {galat}
          </p>
        )}
      </div>
    </dialog>
  );
}
