import { useRef, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { MAKS_ORANG, rapikanNomorHp, saringNomorHp } from "../lib/antrean";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import NomorTiket from "./NomorTiket";
import PilihJumlahOrang from "./PilihJumlahOrang";

// Saat 400, backend mengirim errors: [{ field: 'no_hp', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

/**
 * Tambah antrean manual (pengganti form kertas) dalam dialog: POST /queue.
 * Setelah berhasil, penerima tamu bisa mengirim link status antrean ke pelanggan lewat WhatsApp
 * atau langsung menambah tamu berikutnya.
 */
export default function FormTambahAntrean({ onTutup, onBerhasil }) {
  const [nama, setNama] = useState("");
  const [noHp, setNoHp] = useState("");
  const [jumlah, setJumlah] = useState(2);
  const [galat, setGalat] = useState({});
  const [pesan, setPesan] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [hasil, setHasil] = useState(null);
  const refNama = useRef(null);
  const refHp = useRef(null);

  async function kirim(e) {
    e.preventDefault();
    setPesan("");
    const galatBrowser = {};
    if (nama.trim().length < 2) galatBrowser.nama = "Nama minimal 2 huruf";
    if (!rapikanNomorHp(noHp)) galatBrowser.no_hp = "Nomor HP tidak valid, contoh 081234567890";
    setGalat(galatBrowser);
    if (galatBrowser.nama) return refNama.current?.focus();
    if (galatBrowser.no_hp) return refHp.current?.focus();

    setSedangKirim(true);
    try {
      const { data } = await api.post("/queue", { nama: nama.trim(), no_hp: noHp, jumlah_orang: jumlah });
      setHasil(data.data);
      onBerhasil?.(data.data);
    } catch (error) {
      const perField = ambilErrorPerField(error);
      setGalat(perField);
      setPesan(Object.keys(perField).length > 0 ? "" : getErrorMessage(error));
    } finally {
      setSedangKirim(false);
    }
  }

  function tambahLagi() {
    setHasil(null);
    setNama("");
    setNoHp("");
    setJumlah(2);
    setGalat({});
  }

  if (hasil) {
    const linkWaStatus = `https://wa.me/${hasil.no_hp}?text=${encodeURIComponent(
      `Halo ${hasil.nama}, nomor antrean kamu ${hasil.nomor} di Warung Pengkolan Jati. ` +
        `Pantau giliranmu di sini: ${window.location.origin}${hasil.link_status}`,
    )}`;
    return (
      <Dialog
        judul="Masuk antrean"
        onTutup={onTutup}
        kaki={
          <>
            <a className="tombol tombol--garis tombol--penuh" href={linkWaStatus} target="_blank" rel="noreferrer">
              <Ikon nama="pesan" />
              Kirim link status via WhatsApp
            </a>
            <div className="dialog__tombol">
              <button type="button" className="tombol tombol--garis" onClick={tambahLagi}>
                Tambah lagi
              </button>
              {/* Fokus pindah ke sini saat tampilan berhasil muncul (tombol kirim sudah hilang) */}
              <button type="button" className="tombol tombol--utama" onClick={onTutup} autoFocus>
                Selesai
              </button>
            </div>
          </>
        }
      >
        <div className="tambah-hasil muncul" role="status">
          <NomorTiket nomor={hasil.nomor} ukuran="sedang" />
          <div>
            <p className="tambah-hasil__nama">{hasil.nama}</p>
            <p className="teks-redup angka">
              {hasil.jumlah_orang} orang · posisi {hasil.posisi}
            </p>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      judul="Tambah antrean manual"
      keterangan="Untuk tamu yang mendaftar langsung ke penerima tamu"
      onTutup={onTutup}
      kaki={
        <button
          className="tombol tombol--utama tombol--besar tombol--penuh"
          type="submit"
          form="form-tambah-antrean"
          disabled={sedangKirim}
        >
          {sedangKirim && <span className="spinner" aria-hidden="true" />}
          {sedangKirim ? "Menyimpan" : "Masukkan ke antrean"}
        </button>
      }
    >
      <form id="form-tambah-antrean" className="tambah-form" onSubmit={kirim} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="tambah-nama">
            Nama
          </label>
          <input
            ref={refNama}
            id="tambah-nama"
            placeholder="Masukkan nama tamu"
            value={nama}
            onChange={(e) => setNama(e.target.value)}
            maxLength={100}
            autoComplete="off"
            disabled={sedangKirim}
            aria-invalid={Boolean(galat.nama)}
            aria-describedby={galat.nama ? "tambah-nama-galat" : undefined}
          />
          {galat.nama && (
            <p id="tambah-nama-galat" className="field__error">
              {galat.nama}
            </p>
          )}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="tambah-hp">
            Nomor HP (WhatsApp)
          </label>
          <input
            ref={refHp}
            id="tambah-hp"
            type="tel"
            inputMode="tel"
            value={noHp}
            onChange={(e) => setNoHp(saringNomorHp(e.target.value))}
            maxLength={16}
            placeholder="081234567890"
            autoComplete="off"
            disabled={sedangKirim}
            aria-invalid={Boolean(galat.no_hp)}
            aria-describedby={galat.no_hp ? "tambah-hp-galat" : undefined}
          />
          {galat.no_hp && (
            <p id="tambah-hp-galat" className="field__error">
              {galat.no_hp}
            </p>
          )}
        </div>

        <div className="field">
          <span id="tambah-jumlah-label" className="field__label">
            Jumlah orang
          </span>
          <PilihJumlahOrang
            nilai={jumlah}
            onUbah={setJumlah}
            maks={MAKS_ORANG}
            disabled={sedangKirim}
            idLabel="tambah-jumlah-label"
            idError={galat.jumlah_orang ? "tambah-jumlah-galat" : undefined}
          />
          {galat.jumlah_orang && (
            <p id="tambah-jumlah-galat" className="field__error">
              {galat.jumlah_orang}
            </p>
          )}
        </div>

        {pesan && (
          <p className="pesan-error" role="alert">
            <Ikon nama="peringatan" />
            <span>{pesan}</span>
          </p>
        )}
      </form>
    </Dialog>
  );
}
