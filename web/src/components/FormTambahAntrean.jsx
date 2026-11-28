import { useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { MAKS_ORANG, rapikanNomorHp } from "../lib/antrean";

// Saat 400, backend mengirim errors: [{ field: 'no_hp', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

/**
 * Form tambah antrean manual (pengganti form kertas): POST /queue.
 * Setelah berhasil, penerima tamu bisa mengirim link status antrean ke pelanggan lewat WhatsApp.
 */
export default function FormTambahAntrean({ onTutup }) {
  const [nama, setNama] = useState("");
  const [noHp, setNoHp] = useState("");
  const [jumlah, setJumlah] = useState(2);
  const [galat, setGalat] = useState({});
  const [pesan, setPesan] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [hasil, setHasil] = useState(null);

  async function kirim(e) {
    e.preventDefault();
    setPesan("");
    const galatBrowser = {};
    if (nama.trim().length < 2) galatBrowser.nama = "Nama minimal 2 huruf";
    if (!rapikanNomorHp(noHp)) galatBrowser.no_hp = "Nomor HP tidak valid, contoh 081234567890";
    setGalat(galatBrowser);
    if (Object.keys(galatBrowser).length > 0) return;

    setSedangKirim(true);
    try {
      const { data } = await api.post("/queue", { nama: nama.trim(), no_hp: noHp, jumlah_orang: jumlah });
      setHasil(data.data);
      setNama("");
      setNoHp("");
      setJumlah(2);
    } catch (error) {
      const perField = ambilErrorPerField(error);
      setGalat(perField);
      setPesan(Object.keys(perField).length > 0 ? "" : getErrorMessage(error));
    } finally {
      setSedangKirim(false);
    }
  }

  const linkWaStatus = hasil
    ? `https://wa.me/${hasil.no_hp}?text=${encodeURIComponent(
        `Halo ${hasil.nama}, nomor antrean kamu ${hasil.nomor} di Warung Pengkolan Jati. ` +
          `Pantau giliranmu di sini: ${window.location.origin}${hasil.link_status}`,
      )}`
    : null;

  return (
    <form className="kartu form-tambah" onSubmit={kirim} noValidate>
      <div className="form-tambah__kepala">
        <h2>Tambah antrean manual</h2>
        <button type="button" className="tombol tombol--lembut form-tambah__tutup" onClick={onTutup}>
          Tutup
        </button>
      </div>

      {hasil && (
        <div className="form-tambah__hasil" role="status">
          <p>
            <strong>{hasil.nomor}</strong> · {hasil.nama} ({hasil.jumlah_orang} orang) masuk antrean, posisi{" "}
            {hasil.posisi}.
          </p>
          <a className="tombol tombol--garis" href={linkWaStatus} target="_blank" rel="noreferrer">
            Kirim link status via WhatsApp
          </a>
        </div>
      )}

      <div className="field">
        <label htmlFor="tambah-nama">Nama</label>
        <input
          id="tambah-nama"
          value={nama}
          onChange={(e) => setNama(e.target.value)}
          maxLength={100}
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.nama)}
        />
        {galat.nama && <p className="field__error">{galat.nama}</p>}
      </div>

      <div className="field">
        <label htmlFor="tambah-hp">Nomor HP (WhatsApp)</label>
        <input
          id="tambah-hp"
          type="tel"
          inputMode="tel"
          value={noHp}
          onChange={(e) => setNoHp(e.target.value)}
          placeholder="081234567890"
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.no_hp)}
        />
        {galat.no_hp && <p className="field__error">{galat.no_hp}</p>}
      </div>

      <div className="field">
        <label htmlFor="tambah-jumlah">Jumlah orang</label>
        <input
          id="tambah-jumlah"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAKS_ORANG}
          value={jumlah}
          onChange={(e) => setJumlah(Math.min(MAKS_ORANG, Math.max(1, Number(e.target.value) || 1)))}
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.jumlah_orang)}
        />
        {galat.jumlah_orang && <p className="field__error">{galat.jumlah_orang}</p>}
      </div>

      {pesan && (
        <p className="pesan-error" role="alert">
          {pesan}
        </p>
      )}

      <button className="tombol tombol--utama tombol--penuh" type="submit" disabled={sedangKirim}>
        {sedangKirim ? "Menyimpan..." : "Masukkan ke antrean"}
      </button>
    </form>
  );
}
