import { useEffect, useRef, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { MAKS_ORANG, rapikanNomorHp, saringNomorHp } from "../lib/antrean";
import { akhirPekan, bagianTanggal, formatJam, labelTidakBisa, tanggalPendek, tanggalSedang } from "../lib/booking";
import Ikon from "./Ikon";
import PilihJumlahOrang from "./PilihJumlahOrang";
import "./FormBooking.css";

// Saat 400, backend mengirim errors: [{ field: 'jam', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

/**
 * Formulir booking, dipakai pelanggan (/booking) dan penerima tamu (dialog "Tambah booking").
 * Tanggal dari GET .../dates (Sabtu dan Minggu tidak ditampilkan; tanggal lain yang tidak bisa diberi label
 * Libur/Penuh/Lewat), jam dari GET .../slots?tanggal=, lalu POST. `staf` memakai endpoint staf: tanpa aturan
 * N jam sebelumnya, untuk booking dari WhatsApp atau telepon. Semua aturan tetap diperiksa backend.
 * onBerhasil(data) menerima jawaban POST (berisi token dan link_booking).
 */
export default function FormBooking({ staf = false, onBerhasil }) {
  const dasar = staf ? "/bookings" : "/public/bookings";
  const awalan = staf ? "staf-booking" : "booking";
  const [tanggalan, setTanggalan] = useState(null); // item GET dates, hari biasa saja
  const [tanggal, setTanggal] = useState(null);
  const [slot, setSlot] = useState(null); // jawaban GET slots
  const [jam, setJam] = useState(null);
  const [jumlah, setJumlah] = useState(2);
  const [nama, setNama] = useState("");
  const [noHp, setNoHp] = useState("");
  const [catatan, setCatatan] = useState("");
  const [galat, setGalat] = useState({});
  const [pesan, setPesan] = useState("");
  const [galatMuat, setGalatMuat] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [versi, setVersi] = useState(0); // naik = ambil ulang tanggal dan jam (mis. setelah kuota penuh)
  const refJam = useRef(null);
  const refNama = useRef(null);
  const refHp = useRef(null);

  // Pilihan tanggal. Tanggal yang sudah dipilih dipertahankan selama masih bisa
  useEffect(() => {
    let batal = false;
    api
      .get(`${dasar}/dates`)
      .then(({ data }) => {
        if (batal) return;
        const hariBiasa = data.data.items.filter((i) => !akhirPekan(i.tanggal));
        setTanggalan(hariBiasa);
        setTanggal((lama) =>
          hariBiasa.some((i) => i.tanggal === lama && i.bisa_booking)
            ? lama
            : (hariBiasa.find((i) => i.bisa_booking)?.tanggal ?? null),
        );
        setGalatMuat("");
      })
      .catch((error) => !batal && setGalatMuat(getErrorMessage(error)));
    return () => {
      batal = true;
    };
  }, [dasar, versi]);

  // Jam pada tanggal terpilih. Jam yang sudah dipilih dipertahankan kalau masih tersedia di tanggal baru
  useEffect(() => {
    if (!tanggal) return undefined;
    let batal = false;
    api
      .get(`${dasar}/slots`, { params: { tanggal } })
      .then(({ data }) => {
        if (batal) return;
        setSlot(data.data);
        setJam((lama) => (data.data.slots.some((s) => s.jam === lama && s.tersedia) ? lama : null));
        setGalatMuat("");
      })
      .catch((error) => !batal && setGalatMuat(getErrorMessage(error)));
    return () => {
      batal = true;
    };
  }, [dasar, tanggal, versi]);

  const slotSiap = slot !== null && slot.tanggal === tanggal;
  const adaTanggal = tanggalan?.some((i) => i.bisa_booking) ?? false;

  function ubahField(field, setter) {
    return (e) => {
      setter(e.target.value);
      if (galat[field]) setGalat((g) => ({ ...g, [field]: undefined }));
    };
  }

  async function kirim(e) {
    e.preventDefault();
    setPesan("");
    const galatBaru = {};
    if (!jam) galatBaru.jam = "Pilih jam datang";
    if (nama.trim().length < 2) galatBaru.nama = "Nama minimal 2 huruf";
    if (!rapikanNomorHp(noHp)) galatBaru.no_hp = "Nomor HP tidak valid, contoh 081234567890";
    setGalat(galatBaru);
    if (galatBaru.jam) return refJam.current?.focus();
    if (galatBaru.nama) return refNama.current?.focus();
    if (galatBaru.no_hp) return refHp.current?.focus();

    setSedangKirim(true);
    try {
      const { data } = await api.post(dasar, {
        nama: nama.trim(),
        no_hp: noHp,
        jumlah_orang: jumlah,
        tanggal,
        jam,
        ...(catatan.trim() && { catatan: catatan.trim() }),
      });
      onBerhasil(data.data);
    } catch (error) {
      const perField = ambilErrorPerField(error);
      setGalat(perField);
      setPesan(Object.keys(perField).length > 0 ? "" : getErrorMessage(error));
      // Ketersediaan bisa sudah berubah (kuota penuh, jam terlalu dekat): ambil ulang tanggal dan jam
      if (error.response?.status === 409) setVersi((v) => v + 1);
    } finally {
      setSedangKirim(false);
    }
  }

  return (
    <form className="form-booking" onSubmit={kirim} noValidate>
      {galatMuat && (
        <div className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galatMuat}</span>
          <button type="button" className="tautan" onClick={() => setVersi((v) => v + 1)}>
            Coba lagi
          </button>
        </div>
      )}

      <div className="field">
        <span id={`${awalan}-tanggal-label`} className="field__label">
          Tanggal
        </span>
        {tanggalan === null ? (
          <div className="pilih-tanggal" aria-busy="true" aria-label="Memuat tanggal">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className="kerangka-muat pilih-tanggal__muat" />
            ))}
          </div>
        ) : !adaTanggal ? (
          <p className="form-booking__kosong">
            Belum ada tanggal yang bisa dibooking.{" "}
            {tanggalan.find((i) => i.alasan)?.alasan ?? "Silakan hubungi restoran lewat WhatsApp."}
          </p>
        ) : (
          <div className="pilih-tanggal" role="group" aria-labelledby={`${awalan}-tanggal-label`}>
            {tanggalan.map((t) => {
              const b = bagianTanggal(t.tanggal);
              return (
                <button
                  key={t.tanggal}
                  type="button"
                  aria-pressed={tanggal === t.tanggal}
                  aria-label={t.bisa_booking ? tanggalSedang(t.tanggal) : `${tanggalSedang(t.tanggal)}, ${t.alasan}`}
                  onClick={() => setTanggal(t.tanggal)}
                  disabled={!t.bisa_booking || sedangKirim}
                >
                  <span className="pilih-tanggal__hari">{b.hari}</span>
                  <span className="pilih-tanggal__angka angka">{b.tanggal}</span>
                  <span className="pilih-tanggal__bawah">{t.bisa_booking ? b.bulan : labelTidakBisa(t.alasan)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {adaTanggal && (
        <div className="field">
          <div className="form-booking__kepala">
            <span id={`${awalan}-jam-label`} className="field__label">
              Jam datang
            </span>
            {slotSiap && slot.bisa_booking && (
              <span className="teks-redup angka">Sisa kuota {slot.sisa_kuota} grup</span>
            )}
          </div>
          {!slotSiap ? (
            <div className="pilihan pilih-jam" aria-busy="true" aria-label="Memuat jam">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <span key={i} className="kerangka-muat pilih-jam__muat" />
              ))}
            </div>
          ) : !slot.bisa_booking ? (
            <p className="form-booking__kosong">{slot.alasan}</p>
          ) : (
            <div
              ref={refJam}
              tabIndex={-1}
              className="pilihan pilih-jam"
              role="group"
              aria-labelledby={`${awalan}-jam-label`}
              aria-describedby={galat.jam ? `${awalan}-jam-galat` : undefined}
            >
              {slot.slots.map((s) => (
                <button
                  key={s.jam}
                  type="button"
                  aria-pressed={jam === s.jam}
                  onClick={() => {
                    setJam(s.jam);
                    if (galat.jam) setGalat((g) => ({ ...g, jam: undefined }));
                  }}
                  disabled={!s.tersedia || sedangKirim}
                >
                  {formatJam(s.jam)}
                </button>
              ))}
            </div>
          )}
          {galat.jam && (
            <p id={`${awalan}-jam-galat`} className="field__error">
              {galat.jam}
            </p>
          )}
        </div>
      )}

      <div className="field">
        <span id={`${awalan}-jumlah-label`} className="field__label">
          Jumlah orang
        </span>
        <PilihJumlahOrang
          nilai={jumlah}
          onUbah={setJumlah}
          maks={MAKS_ORANG}
          disabled={sedangKirim}
          idLabel={`${awalan}-jumlah-label`}
          idError={galat.jumlah_orang ? `${awalan}-jumlah-galat` : undefined}
        />
        {galat.jumlah_orang && (
          <p id={`${awalan}-jumlah-galat`} className="field__error">
            {galat.jumlah_orang}
          </p>
        )}
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${awalan}-nama`}>
          Nama
        </label>
        <input
          ref={refNama}
          id={`${awalan}-nama`}
          value={nama}
          onChange={ubahField("nama", setNama)}
          placeholder={staf ? "Nama tamu" : "Nama pemesan"}
          autoComplete={staf ? "off" : "name"}
          maxLength={100}
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.nama)}
          aria-describedby={galat.nama ? `${awalan}-nama-galat` : undefined}
        />
        {galat.nama && (
          <p id={`${awalan}-nama-galat`} className="field__error">
            {galat.nama}
          </p>
        )}
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${awalan}-hp`}>
          Nomor HP (WhatsApp)
        </label>
        <input
          ref={refHp}
          id={`${awalan}-hp`}
          type="tel"
          inputMode="tel"
          value={noHp}
          onChange={ubahField("no_hp", (isi) => setNoHp(saringNomorHp(isi)))}
          maxLength={16}
          placeholder="081234567890"
          autoComplete={staf ? "off" : "tel"}
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.no_hp)}
          aria-describedby={galat.no_hp ? `${awalan}-hp-galat` : `${awalan}-hp-bantuan`}
        />
        {galat.no_hp ? (
          <p id={`${awalan}-hp-galat`} className="field__error">
            {galat.no_hp}
          </p>
        ) : (
          <p id={`${awalan}-hp-bantuan`} className="field__bantuan">
            {staf ? "Untuk mengirim pengingat booking" : "Untuk konfirmasi dan pengingat booking lewat WhatsApp"}
          </p>
        )}
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${awalan}-catatan`}>
          Catatan <span className="form-booking__opsional">(opsional)</span>
        </label>
        <input
          id={`${awalan}-catatan`}
          value={catatan}
          onChange={ubahField("catatan", setCatatan)}
          placeholder="Contoh: minta saung, ada yang ulang tahun"
          autoComplete="off"
          maxLength={200}
          disabled={sedangKirim}
          aria-invalid={Boolean(galat.catatan)}
          aria-describedby={galat.catatan ? `${awalan}-catatan-galat` : undefined}
        />
        {galat.catatan && (
          <p id={`${awalan}-catatan-galat`} className="field__error">
            {galat.catatan}
          </p>
        )}
      </div>

      {pesan && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{pesan}</span>
        </p>
      )}

      <button
        className="tombol tombol--utama tombol--besar tombol--penuh"
        type="submit"
        disabled={sedangKirim || !adaTanggal || !slotSiap || !slot.bisa_booking}
      >
        {sedangKirim && <span className="spinner" aria-hidden="true" />}
        {sedangKirim
          ? "Menyimpan"
          : jam && slotSiap
            ? `${staf ? "Catat" : "Booking"} ${tanggalPendek(tanggal)}, ${formatJam(jam)}`
            : staf
              ? "Catat booking"
              : "Booking sekarang"}
      </button>
    </form>
  );
}
