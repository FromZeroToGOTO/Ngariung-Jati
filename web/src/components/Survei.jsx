import { useId, useState } from "react";
import { getErrorMessage } from "../lib/api";
import Ikon from "./Ikon";
import "./Survei.css";

// Survei kepuasan setelah lunas (kontrak API kelompok I). Anonim: tanpa nama dan nomor HP.

const ARTI_BINTANG = { 1: "Sangat kurang", 2: "Kurang", 3: "Cukup", 4: "Baik", 5: "Sangat baik" };
const ASPEK = [
  ["rating_rasa", "Rasa makanan"],
  ["rating_waktu_tunggu", "Waktu tunggu"],
  ["rating_pelayanan", "Pelayanan"],
];
const MAKS_KOMENTAR = 1000;

/**
 * Pilih 1-5 bintang (radiogroup, panah kiri/kanan untuk keyboard).
 * bisaKosong: ketuk bintang yang sama sekali lagi untuk menghapus pilihan (aspek opsional).
 */
function PilihBintang({ nilai, onUbah, label, besar = false, bisaKosong = false }) {
  function tekanTombol(e) {
    const arah = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!arah) return;
    e.preventDefault();
    const baru = Math.min(5, Math.max(1, (nilai ?? 0) + arah));
    onUbah(baru);
    e.currentTarget.querySelectorAll("button")[baru - 1]?.focus();
  }

  return (
    <div className={"bintang" + (besar ? " bintang--besar" : "")} role="radiogroup" aria-label={label} onKeyDown={tekanTombol}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={nilai === n}
          aria-label={`${n} bintang, ${ARTI_BINTANG[n].toLowerCase()}`}
          tabIndex={(nilai ?? 1) === n ? 0 : -1}
          className={"bintang__tombol" + (nilai >= n ? " bintang__tombol--isi" : "")}
          onClick={() => onUbah(bisaKosong && nilai === n ? null : n)}
        >
          <Ikon nama="bintang" ukuran={besar ? 36 : 24} />
        </button>
      ))}
    </div>
  );
}

/** Formulir survei. onKirim(body) mengirim ke backend; error-nya tampil di sini */
export function FormSurvei({ onKirim }) {
  const [rating, setRating] = useState(null);
  const [aspek, setAspek] = useState({ rating_rasa: null, rating_waktu_tunggu: null, rating_pelayanan: null });
  const [komentar, setKomentar] = useState("");
  const [sedang, setSedang] = useState(false);
  const [galat, setGalat] = useState("");
  const idKomentar = useId();
  const idJudul = useId();

  async function kirim(e) {
    e.preventDefault();
    if (!rating) return;
    setSedang(true);
    setGalat("");
    try {
      await onKirim({ rating, ...aspek, komentar: komentar.trim() || null });
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedang(false);
    }
  }

  return (
    <form className="kartu survei" onSubmit={kirim} aria-labelledby={idJudul} noValidate>
      <div>
        <h2 id={idJudul} className="survei__judul">
          Bagaimana kunjunganmu?
        </h2>
        <p className="teks-redup">Penilaianmu membantu kami memperbaiki rasa dan pelayanan.</p>
      </div>

      <div className="survei__utama">
        <PilihBintang nilai={rating} onUbah={setRating} label="Penilaian keseluruhan" besar />
        <p className="survei__arti" aria-live="polite">
          {rating ? ARTI_BINTANG[rating] : "Ketuk bintang untuk menilai"}
        </p>
      </div>

      <fieldset className="survei__aspek">
        <legend className="field__label">Lebih rinci (boleh dilewati)</legend>
        {ASPEK.map(([kunci, label]) => (
          <div key={kunci} className="survei__baris-aspek">
            <span>{label}</span>
            <PilihBintang nilai={aspek[kunci]} onUbah={(n) => setAspek((lama) => ({ ...lama, [kunci]: n }))} label={label} bisaKosong />
          </div>
        ))}
      </fieldset>

      <div className="field">
        <label className="field__label" htmlFor={idKomentar}>
          Komentar (boleh dilewati)
        </label>
        <textarea
          id={idKomentar}
          className="survei__komentar"
          value={komentar}
          onChange={(e) => setKomentar(e.target.value)}
          maxLength={MAKS_KOMENTAR}
          rows={3}
          placeholder="Misalnya: bakakaknya enak, tapi sambalnya kurang pedas"
        />
        <p className="field__bantuan survei__hitung angka">
          {komentar.length}/{MAKS_KOMENTAR}
        </p>
      </div>

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      <button type="submit" className="tombol tombol--utama tombol--besar tombol--penuh" disabled={!rating || sedang}>
        {sedang && <span className="spinner" aria-hidden="true" />}
        Kirim penilaian
      </button>
      <p className="survei__anonim teks-redup">
        <Ikon nama="gembok" ukuran={14} />
        Anonim: nama dan nomor HP tidak disimpan.
      </p>
    </form>
  );
}

/** Setelah survei terkirim (juga saat halaman dibuka lagi) */
export function TerimaKasihSurvei() {
  return (
    <div className="kartu info-kunjungan survei-terima-kasih">
      <Ikon nama="bintang" />
      <div>
        <p className="info-kunjungan__judul">Terima kasih atas penilaianmu!</p>
        <p className="teks-redup">Sampai jumpa lagi di Warung Pengkolan Jati.</p>
      </div>
    </div>
  );
}
