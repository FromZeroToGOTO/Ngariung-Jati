import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import NomorTiket from "../components/NomorTiket";
import PilihJumlahOrang from "../components/PilihJumlahOrang";
import { FOTO_SAUNG } from "../data/foto";
import { api, getErrorMessage } from "../lib/api";
import {
  MAKS_ORANG,
  STATUS_AKTIF,
  ambilTokenAntrean,
  hapusTokenAntrean,
  rapikanNomorHp,
  saringNomorHp,
  simpanTokenAntrean,
} from "../lib/antrean";
import "./HalamanAntreanPelanggan.css";

// Halaman dari QR di pintu masuk: POST /public/queue (tanpa login)

// Pemeriksaan cepat di browser; pemeriksaan utama tetap di backend
const PERIKSA = {
  nama: (v) => (v.trim().length < 2 ? "Nama minimal 2 huruf" : undefined),
  no_hp: (v) => (rapikanNomorHp(v) ? undefined : "Nomor HP tidak valid, contoh 081234567890"),
  jumlah_orang: (v) => (v < 1 || v > MAKS_ORANG ? `Jumlah orang 1–${MAKS_ORANG}` : undefined),
};

// Saat 400, backend mengirim errors: [{ field: 'no_hp', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

function LangkahAntrean() {
  return (
    <ol className="langkah">
      <li>
        <span className="langkah__no">1</span>
        <p>Isi nama dan nomor WhatsApp</p>
      </li>
      <li>
        <span className="langkah__no">2</span>
        <p>
          Pantau giliranmu dari HP
          <small>Halaman status diperbarui otomatis</small>
        </p>
      </li>
      <li>
        <span className="langkah__no">3</span>
        <p>Datang ke penerima tamu saat dipanggil</p>
      </li>
    </ol>
  );
}

export default function HalamanDaftarAntrean() {
  const navigate = useNavigate();
  const [nilai, setNilai] = useState({ nama: "", no_hp: "", jumlah_orang: 2 });
  const [galat, setGalat] = useState({});
  const [pesan, setPesan] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [antreanAktif, setAntreanAktif] = useState(null); // { token, nomor } yang tersimpan di HP ini
  const [info, setInfo] = useState(null); // GET /public/info: jam buka, buka_sekarang
  const refNama = useRef(null);
  const refHp = useRef(null);

  // Restoran tutup? Beri tahu sebelum formulir diisi (backend tetap menolak dengan 409). Diulang tiap menit
  useEffect(() => {
    let batal = false;
    const muat = () =>
      api
        .get("/public/info")
        .then(({ data }) => !batal && setInfo(data.data))
        .catch(() => {
          /* info hanya pelengkap: formulir tetap bisa dipakai */
        });
    void muat();
    const pewaktu = setInterval(() => void muat(), 60_000);
    return () => {
      batal = true;
      clearInterval(pewaktu);
    };
  }, []);
  const tutup = info?.buka_sekarang === false;

  // HP ini sudah punya antrean aktif? Tampilkan pintasan ke halaman statusnya
  useEffect(() => {
    const token = ambilTokenAntrean();
    if (!token) return;
    api
      .get(`/public/queue/${token}`)
      .then(({ data }) => {
        // hadir_sebagian tetap aktif (sama dengan backend: nomor HP belum bisa daftar lagi sampai sisa rombongan datang)
        if (STATUS_AKTIF.includes(data.data.status)) {
          setAntreanAktif({ token, nomor: data.data.nomor, sebagianDuduk: data.data.status === "hadir_sebagian" });
        }
        else hapusTokenAntrean();
      })
      .catch((error) => {
        if (error.response?.status === 404) hapusTokenAntrean();
      });
  }, []);

  function ubah(field, isi) {
    setNilai((n) => ({ ...n, [field]: isi }));
    // Galat yang sudah tampil langsung hilang begitu isian benar
    if (galat[field]) setGalat((g) => ({ ...g, [field]: PERIKSA[field](isi) }));
  }

  // Periksa saat kolom ditinggalkan, bukan di setiap ketikan
  const periksaSaatKeluar = (field) => () => {
    if (nilai[field] !== "") setGalat((g) => ({ ...g, [field]: PERIKSA[field](nilai[field]) }));
  };

  async function kirim(e) {
    e.preventDefault();
    setPesan("");
    const galatBaru = Object.fromEntries(Object.keys(PERIKSA).map((f) => [f, PERIKSA[f](nilai[f])]));
    setGalat(galatBaru);
    // Fokus ke kolom pertama yang salah
    if (galatBaru.nama) return refNama.current?.focus();
    if (galatBaru.no_hp) return refHp.current?.focus();
    if (galatBaru.jumlah_orang) return;

    setSedangKirim(true);
    try {
      const { data } = await api.post("/public/queue", {
        nama: nilai.nama.trim(),
        no_hp: nilai.no_hp,
        jumlah_orang: nilai.jumlah_orang,
      });
      simpanTokenAntrean(data.data.token);
      navigate(`/antrean/${data.data.token}`);
    } catch (error) {
      // 400 → per field; 409 (nomor HP masih antre / restoran tutup) dan 429 → pesan umum dari backend
      const perField = ambilErrorPerField(error);
      setGalat(perField);
      setPesan(Object.keys(perField).length > 0 ? "" : getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  return (
    <KerangkaPelanggan
      label="Waiting list"
      judul="Wilujeng sumping."
      samping={<LangkahAntrean />}
      tengah
      foto={FOTO_SAUNG}
      kembali="/"
    >
      {antreanAktif && (
        <Link className="kartu antrean-aktif muncul" to={`/antrean/${antreanAktif.token}`}>
          <NomorTiket nomor={antreanAktif.nomor} />
          <span className="antrean-aktif__teks">
            <span>{antreanAktif.sebagianDuduk ? "Sebagian rombonganmu sudah duduk" : "Kamu sudah punya antrean aktif"}</span>
            <span className="teks-redup">{antreanAktif.sebagianDuduk ? "Lihat status antreanmu" : "Lihat status giliranmu"}</span>
          </span>
          <Ikon nama="kanan" />
        </Link>
      )}

      {tutup && (
        <div className="kartu info-tutup" role="status">
          <Ikon nama="jam" />
          <div>
            <p className="info-tutup__judul">Restoran sedang tutup</p>
            <p className="teks-redup angka">
              Waiting list dibuka pukul {info.jam_buka.replace(":", ".")}–{info.jam_tutup.replace(":", ".")} WIB.
            </p>
          </div>
        </div>
      )}

      <form className="kartu form-daftar muncul" onSubmit={kirim} noValidate>
        {!tutup && (
          <p className="form-daftar__pengantar">
            Isi data di bawah untuk masuk waiting list, lalu pantau giliranmu langsung dari HP.
          </p>
        )}

        <div className="field">
          <label className="field__label" htmlFor="nama">
            Nama
          </label>
          <input
            ref={refNama}
            id="nama"
            value={nilai.nama}
            onChange={(e) => ubah("nama", e.target.value)}
            onBlur={periksaSaatKeluar("nama")}
            placeholder="Masukkan nama pemesan"
            autoComplete="name"
            maxLength={100}
            disabled={sedangKirim}
            aria-invalid={Boolean(galat.nama)}
            aria-describedby={galat.nama ? "nama-galat" : undefined}
          />
          {galat.nama && (
            <p id="nama-galat" className="field__error">
              {galat.nama}
            </p>
          )}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="no_hp">
            Nomor HP (WhatsApp)
          </label>
          <input
            ref={refHp}
            id="no_hp"
            type="tel"
            inputMode="tel"
            value={nilai.no_hp}
            onChange={(e) => ubah("no_hp", saringNomorHp(e.target.value))}
            onBlur={periksaSaatKeluar("no_hp")}
            maxLength={16}
            placeholder="081234567890"
            autoComplete="tel"
            disabled={sedangKirim}
            aria-invalid={Boolean(galat.no_hp)}
            aria-describedby={galat.no_hp ? "no_hp-galat" : "no_hp-bantuan"}
          />
          {galat.no_hp ? (
            <p id="no_hp-galat" className="field__error">
              {galat.no_hp}
            </p>
          ) : (
            <p id="no_hp-bantuan" className="field__bantuan">
              Hanya untuk memberi tahu giliranmu lewat WhatsApp
            </p>
          )}
        </div>

        <div className="field">
          <span id="jumlah-label" className="field__label">
            Jumlah orang
          </span>
          <PilihJumlahOrang
            nilai={nilai.jumlah_orang}
            onUbah={(n) => ubah("jumlah_orang", n)}
            maks={MAKS_ORANG}
            disabled={sedangKirim}
            idLabel="jumlah-label"
            idError={galat.jumlah_orang ? "jumlah-galat" : undefined}
          />
          {galat.jumlah_orang && (
            <p id="jumlah-galat" className="field__error">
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

        <button className="tombol tombol--utama tombol--besar tombol--penuh" type="submit" disabled={sedangKirim || tutup}>
          {sedangKirim && <span className="spinner" aria-hidden="true" />}
          {sedangKirim ? "Mendaftarkan" : tutup ? `Dibuka pukul ${info.jam_buka.replace(":", ".")}` : "Ambil nomor antrean"}
        </button>
      </form>
    </KerangkaPelanggan>
  );
}
