import { useEffect, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { MAKS_ORANG, rapikanNomorHp } from "../lib/antrean";
import { formatTanggalPanjang, tanggalWib } from "../lib/booking";
import "../pages/HalamanAntreanPelanggan.css"; // stepper jumlah orang
import "../pages/HalamanBooking.css";

// Saat 400, backend mengirim errors: [{ field: 'no_hp', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

const MAKS_HARI = 14; // sama dengan settings booking.maks_hari_ke_depan bawaan; backend tetap memeriksa

/**
 * Form booking: tanggal -> slot jam (GET /public/bookings/slots) -> data tamu.
 *   staf = false: pelanggan, POST /public/bookings (paling lambat 6 jam sebelumnya)
 *   staf = true : penerima tamu mencatat booking lewat telepon/WA, POST /bookings (boleh kurang dari 6 jam)
 * onBerhasil(data) dipanggil dengan isi respons 201.
 */
export default function FormBooking({ staf = false, onBerhasil, onTutup }) {
  const [tanggal, setTanggal] = useState(() => tanggalWib(staf ? 0 : 1));
  const [infoSlot, setInfoSlot] = useState(null); // isi GET slots untuk `tanggal`
  const [galatSlot, setGalatSlot] = useState("");
  const [sekarang, setSekarang] = useState(() => Date.now()); // diperbarui setiap slot dimuat
  const [jam, setJam] = useState("");
  const [nama, setNama] = useState("");
  const [noHp, setNoHp] = useState("");
  const [jumlah, setJumlah] = useState(4);
  const [catatan, setCatatan] = useState("");
  const [galat, setGalat] = useState({});
  const [pesan, setPesan] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);

  useEffect(() => {
    if (!tanggal) return undefined;
    let batal = false;
    api
      .get("/public/bookings/slots", { params: { tanggal } })
      .then(({ data }) => {
        if (batal) return;
        setInfoSlot(data.data);
        setSekarang(Date.now());
        setGalatSlot("");
      })
      .catch((error) => {
        if (!batal) setGalatSlot(getErrorMessage(error));
      });
    return () => {
      batal = true;
    };
  }, [tanggal]);

  function gantiTanggal(nilai) {
    setTanggal(nilai);
    setInfoSlot(null);
    setJam("");
  }

  // Pelanggan: ikuti "tersedia" dari backend (aturan 6 jam). Staf: cukup jam yang belum lewat
  const slotBisaDipilih = (s) =>
    staf ? new Date(`${tanggal}T${s.jam}:00+07:00`).getTime() > sekarang : s.tersedia;
  const slots = infoSlot?.slots ?? [];
  const adaSlot = slots.some(slotBisaDipilih);
  const tanggalBisa = staf ? slots.length > 0 && adaSlot : infoSlot?.bisa_booking;

  async function kirim(e) {
    e.preventDefault();
    setPesan("");
    const galatBrowser = {};
    if (!jam) galatBrowser.jam = "Pilih jam kedatangan";
    if (nama.trim().length < 2) galatBrowser.nama = "Nama minimal 2 huruf";
    if (!rapikanNomorHp(noHp)) galatBrowser.no_hp = "Nomor HP tidak valid, contoh 081234567890";
    setGalat(galatBrowser);
    if (Object.keys(galatBrowser).length > 0) return;

    setSedangKirim(true);
    try {
      const { data } = await api.post(staf ? "/bookings" : "/public/bookings", {
        nama: nama.trim(),
        no_hp: noHp,
        jumlah_orang: jumlah,
        tanggal,
        jam,
        catatan: catatan.trim() || undefined,
      });
      onBerhasil(data.data);
    } catch (error) {
      const perField = ambilErrorPerField(error);
      setGalat(perField);
      setPesan(Object.keys(perField).length > 0 ? "" : getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  let isiSlot;
  if (galatSlot) {
    isiSlot = (
      <p className="pesan-error" role="alert">
        {galatSlot}
      </p>
    );
  } else if (!infoSlot) {
    isiSlot = <p className="teks-redup">Memuat jam yang tersedia...</p>;
  } else if (!tanggalBisa) {
    isiSlot = <p className="booking__alasan">{infoSlot.alasan ?? "Tidak ada jam yang bisa dipilih di tanggal ini."}</p>;
  } else {
    isiSlot = (
      <>
        <div className="booking__slot" role="group" aria-label="Jam kedatangan">
          {slots.map((s) => {
            const bisa = slotBisaDipilih(s);
            return (
              <button
                key={s.jam}
                type="button"
                className={"booking__slot-item" + (jam === s.jam ? " booking__slot-item--dipilih" : "")}
                aria-pressed={jam === s.jam}
                disabled={!bisa || sedangKirim}
                onClick={() => setJam(s.jam)}
              >
                {s.jam}
              </button>
            );
          })}
        </div>
        <p className="teks-redup">
          Sisa kuota tanggal ini: {infoSlot.sisa_kuota} grup.
          {!staf && " Jam yang tidak bisa dipilih sudah kurang dari 6 jam dari sekarang."}
        </p>
      </>
    );
  }

  return (
    <form className="kartu booking__form" onSubmit={kirim} noValidate>
      {onTutup && (
        <div className="form-tambah__kepala">
          <h2>Tambah booking</h2>
          <button type="button" className="tombol tombol--lembut form-tambah__tutup" onClick={onTutup}>
            Tutup
          </button>
        </div>
      )}

      <div className="field">
        <label htmlFor="booking-tanggal">Tanggal datang</label>
        <input
          id="booking-tanggal"
          type="date"
          value={tanggal}
          min={tanggalWib(0)}
          max={tanggalWib(MAKS_HARI)}
          onChange={(e) => gantiTanggal(e.target.value)}
          disabled={sedangKirim}
        />
        {tanggal && <p className="teks-redup">{formatTanggalPanjang(tanggal)}</p>}
      </div>

      <div className="field">
        <span className="booking__label">Jam datang</span>
        {isiSlot}
        {galat.jam && <p className="field__error">{galat.jam}</p>}
      </div>

      <div className="field">
        <span className="booking__label">Jumlah orang</span>
        <div className="antrean-p__stepper">
          <button
            type="button"
            className="tombol tombol--garis"
            onClick={() => setJumlah((n) => Math.max(1, n - 1))}
            disabled={sedangKirim || jumlah <= 1}
            aria-label="Kurangi jumlah orang"
          >
            −
          </button>
          <output aria-live="polite">{jumlah} orang</output>
          <button
            type="button"
            className="tombol tombol--garis"
            onClick={() => setJumlah((n) => Math.min(MAKS_ORANG, n + 1))}
            disabled={sedangKirim || jumlah >= MAKS_ORANG}
            aria-label="Tambah jumlah orang"
          >
            +
          </button>
        </div>
        {galat.jumlah_orang && <p className="field__error">{galat.jumlah_orang}</p>}
      </div>

      <div className="field">
        <label htmlFor="booking-nama">Nama</label>
        <input
          id="booking-nama"
          value={nama}
          onChange={(e) => setNama(e.target.value)}
          autoComplete={staf ? "off" : "name"}
          maxLength={100}
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.nama)}
        />
        {galat.nama && <p className="field__error">{galat.nama}</p>}
      </div>

      <div className="field">
        <label htmlFor="booking-hp">Nomor HP (WhatsApp)</label>
        <input
          id="booking-hp"
          type="tel"
          inputMode="tel"
          value={noHp}
          onChange={(e) => setNoHp(e.target.value)}
          placeholder="081234567890"
          autoComplete={staf ? "off" : "tel"}
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.no_hp)}
        />
        {galat.no_hp && <p className="field__error">{galat.no_hp}</p>}
      </div>

      <div className="field">
        <label htmlFor="booking-catatan">Catatan (opsional)</label>
        <textarea
          id="booking-catatan"
          className="booking__catatan"
          value={catatan}
          onChange={(e) => setCatatan(e.target.value)}
          placeholder="Misalnya: minta saung"
          maxLength={200}
          rows={2}
          disabled={sedangKirim}
        />
      </div>

      {pesan && (
        <p className="pesan-error" role="alert">
          {pesan}
        </p>
      )}

      <button className="tombol tombol--utama tombol--penuh" type="submit" disabled={sedangKirim || !tanggalBisa}>
        {sedangKirim ? "Menyimpan..." : "Booking sekarang"}
      </button>
      {!staf && (
        <p className="booking__catatan-kecil teks-redup">
          Tanpa DP. Booking hanya Senin–Jumat (bukan libur nasional). Kalau terlambat lebih dari 15 menit dari jam
          booking, booking batal otomatis.
        </p>
      )}
    </form>
  );
}
