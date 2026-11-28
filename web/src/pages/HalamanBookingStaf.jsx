import { useCallback, useEffect, useRef, useState } from "react";
import { AngkaKartu, Kosong } from "../components/DasborStaf";
import Dialog from "../components/Dialog";
import DialogDudukkan from "../components/DialogDudukkan";
import DialogKonfirmasi from "../components/DialogKonfirmasi";
import FormBooking from "../components/FormBooking";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import { formatJamWib } from "../lib/antrean";
import { LABEL_STATUS_BOOKING, formatJam, tanggalPanjang, tanggalSedang } from "../lib/booking";
import { hariIniWib, mundurHari } from "../lib/tanggal";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanAntrean.css";
import "./HalamanBookingStaf.css";

// Booking untuk penerima tamu (/penerima-tamu/booking). Data: GET /bookings per tanggal (WIB), diambil ulang saat
// ada kabar booking:berubah. Tamu booking datang: ada meja -> Dudukkan (POST /sessions + booking_id), belum ada ->
// Masuk antrean (POST /queue + booking_id, antre di bawah walk-in). Booking dari WhatsApp atau telepon dicatat lewat
// "Tambah booking". Yang lewat batas datang dibatalkan otomatis oleh backend.

const SARING = [
  ["semua", "Semua"],
  ["aktif", "Akan datang"],
  ["hadir", "Sudah datang"],
  ["batal", "Batal"],
];
const STATUS_BATAL = ["batal_otomatis", "dibatalkan"];
const KELAS_STATUS = { hadir: "tag--hijau", batal_otomatis: "tag--redup", dibatalkan: "tag--redup" };

const cocokSaring = (b, saring) =>
  saring === "semua" || (saring === "batal" ? STATUS_BATAL.includes(b.status) : b.status === saring);

/** Cari kode, nama, atau nomor HP (boleh ditulis 08..., tersimpan 628...) */
function cocokCari(b, kata) {
  if (!kata) return true;
  if (b.nama.toLowerCase().includes(kata) || b.kode.toLowerCase().includes(kata)) return true;
  const angka = kata.replace(/\D/g, "");
  if (angka.length < 3) return false;
  return b.no_hp.includes(angka) || (angka.startsWith("0") && b.no_hp.includes(`62${angka.slice(1)}`));
}

export default function HalamanBookingStaf() {
  const { tampilkan } = useToast();
  const [tanggal, setTanggal] = useState(hariIniWib);
  const [data, setData] = useState(null); // { items, meta, ringkasan }
  const [galat, setGalat] = useState("");
  const [saring, setSaring] = useState("semua");
  const [cari, setCari] = useState("");
  const [dudukkan, setDudukkan] = useState(null); // booking yang sedang didudukkan
  const [konfirmasi, setKonfirmasi] = useState(null); // { jenis: "antre" | "batal", booking }
  const [formTerbuka, setFormTerbuka] = useState(false);
  const tanggalTerkini = useRef(tanggal);

  useEffect(() => {
    tanggalTerkini.current = tanggal;
  }, [tanggal]);

  // Satu tanggal paling banyak 50 booking terhitung kuota, jadi satu halaman 100 cukup; saring dan cari di browser
  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/bookings", { params: { tanggal, limit: 100 } });
      // Jawaban untuk tanggal lama yang datang terlambat (tanggal sudah diganti) tidak dipakai
      if (tanggal !== tanggalTerkini.current) return;
      setData(res.data);
      setGalat("");
    } catch (error) {
      if (tanggal === tanggalTerkini.current) setGalat(getErrorMessage(error));
    }
  }, [tanggal]);

  const muatSebentarLagi = useMuatOtomatis(muat);
  const tersambung = useSoketStaf({ "booking:berubah": muatSebentarLagi }, () => void muat());

  async function masukAntrean(b) {
    try {
      const { data: res } = await api.post("/queue", { booking_id: b.id });
      tampilkan(`${b.kode} masuk antrean sebagai ${res.data.nomor}`);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      setKonfirmasi(null);
      void muat();
    }
  }

  async function batalkan(b) {
    try {
      await api.patch(`/bookings/${b.id}/status`, { status: "dibatalkan" });
      tampilkan(`Booking ${b.kode} dibatalkan`);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      setKonfirmasi(null);
      void muat();
    }
  }

  const hariIni = hariIniWib();
  const sesuaiTanggal = data?.ringkasan.tanggal === tanggal; // data tanggal sebelumnya belum diganti
  const items = sesuaiTanggal ? data.items : [];
  const kata = cari.trim().toLowerCase();
  const tampil = items.filter((b) => cocokSaring(b, saring) && cocokCari(b, kata));
  const ringkasan = sesuaiTanggal ? data.ringkasan : null;

  return (
    <KerangkaStaf
      judul="Booking"
      keterangan={
        <>
          <span>{tanggal === hariIni ? `Hari ini, ${tanggalPanjang(tanggal)}` : tanggalPanjang(tanggal)}</span>
          <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
            {tersambung ? "Tersambung" : "Menyambungkan"}
          </span>
        </>
      }
      aksi={
        <button type="button" className="tombol tombol--garis" onClick={() => setFormTerbuka(true)}>
          <Ikon nama="tambah" />
          Tambah booking
        </button>
      }
    >
      {galat && (
        <div className="pesan-error dasbor__galat" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
          <button type="button" className="tautan" onClick={() => void muat()}>
            Coba lagi
          </button>
        </div>
      )}

      <div className="booking-hari" role="group" aria-label="Pilih tanggal">
        <button
          type="button"
          className="tombol tombol--garis tombol--ikon"
          onClick={() => setTanggal((t) => mundurHari(t, 1))}
          aria-label="Tanggal sebelumnya"
        >
          <Ikon nama="kiri" />
        </button>
        <p className="booking-hari__label" aria-live="polite">
          {tanggalSedang(tanggal)}
        </p>
        <button
          type="button"
          className="tombol tombol--garis tombol--ikon"
          onClick={() => setTanggal((t) => mundurHari(t, -1))}
          aria-label="Tanggal berikutnya"
        >
          <Ikon nama="kanan" />
        </button>
        {tanggal !== hariIni && (
          <button type="button" className="tombol tombol--hantu" onClick={() => setTanggal(hariIni)}>
            Hari ini
          </button>
        )}
      </div>

      <section className="ringkasan" aria-label="Ringkasan booking">
        <AngkaKartu label="Akan datang" nilai={ringkasan?.aktif} sub="grup" />
        <AngkaKartu label="Sudah datang" nilai={ringkasan?.hadir} sub="grup" />
        <AngkaKartu
          label="Kuota"
          nilai={ringkasan ? `${ringkasan.kuota_terpakai}/${ringkasan.kuota_maks}` : undefined}
          sub="grup terpakai"
          perhatian={ringkasan ? ringkasan.kuota_terpakai >= ringkasan.kuota_maks : false}
        />
      </section>

      <div className="booking-saring">
        <div className="saring" role="group" aria-label="Saring status booking">
          {SARING.map(([kunci, label]) => (
            <button key={kunci} type="button" aria-pressed={saring === kunci} onClick={() => setSaring(kunci)}>
              {label}
              <span className="angka">{items.filter((b) => cocokSaring(b, kunci)).length}</span>
            </button>
          ))}
        </div>
        <label className="cari booking-cari">
          <Ikon nama="cari" />
          <span className="tak-terlihat">Cari booking</span>
          <input
            type="search"
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            placeholder="Cari kode, nama, atau nomor HP"
            autoComplete="off"
          />
        </label>
      </div>

      {!sesuaiTanggal ? (
        galat ? null : <BarisMuat />
      ) : items.length === 0 ? (
        <Kosong judul="Belum ada booking">
          {tanggal < hariIni ? "Tidak ada booking di tanggal ini" : "Booking online dan yang dicatat staf muncul di sini"}
        </Kosong>
      ) : tampil.length === 0 ? (
        <Kosong judul="Tidak ada yang cocok">Coba kata atau saringan lain</Kosong>
      ) : (
        <ul className="daftar booking-daftar">
          {tampil.map((b) => (
            <BarisBooking
              key={b.id}
              booking={b}
              bisaDatang={tanggal === hariIni}
              onDudukkan={() => setDudukkan(b)}
              onAntre={() => setKonfirmasi({ jenis: "antre", booking: b })}
              onBatal={() => setKonfirmasi({ jenis: "batal", booking: b })}
            />
          ))}
        </ul>
      )}
      {sesuaiTanggal && data.meta.total > data.items.length && (
        <p className="booking-lebih teks-redup angka">
          Menampilkan {data.items.length} dari {data.meta.total} booking
        </p>
      )}

      {formTerbuka && (
        <DialogTambahBooking
          onTutup={() => setFormTerbuka(false)}
          onBerhasil={(baru) => {
            setTanggal(baru.tanggal);
            muatSebentarLagi();
          }}
        />
      )}

      {dudukkan && (
        <DialogDudukkan
          booking={dudukkan}
          onTutup={() => setDudukkan(null)}
          onSelesai={(namaMeja) => {
            tampilkan(`${dudukkan.kode} didudukkan di ${namaMeja}`);
            setDudukkan(null);
            void muat();
          }}
        />
      )}

      {konfirmasi?.jenis === "antre" && (
        <DialogKonfirmasi
          judul={`Masukkan ${konfirmasi.booking.kode} ke antrean?`}
          pesan={`${konfirmasi.booking.nama} (${konfirmasi.booking.jumlah_orang} orang) menunggu meja di waiting list, di bawah tamu walk-in. Booking ditandai sudah datang.`}
          labelSetuju="Masukkan antrean"
          onSetuju={() => masukAntrean(konfirmasi.booking)}
          onTutup={() => setKonfirmasi(null)}
        />
      )}

      {konfirmasi?.jenis === "batal" && (
        <DialogKonfirmasi
          judul={`Batalkan booking ${konfirmasi.booking.kode}?`}
          pesan={`Booking ${konfirmasi.booking.nama} untuk ${tanggalSedang(konfirmasi.booking.tanggal)} pukul ${formatJam(konfirmasi.booking.jam)} dibatalkan dan kuotanya kembali. Kabari tamu lewat WhatsApp kalau perlu.`}
          labelSetuju="Batalkan booking"
          bahaya
          onSetuju={() => batalkan(konfirmasi.booking)}
          onTutup={() => setKonfirmasi(null)}
        />
      )}
    </KerangkaStaf>
  );
}

function BarisBooking({ booking: b, bisaDatang, onDudukkan, onAntre, onBatal }) {
  const aktif = b.status === "aktif";
  return (
    <li className={"baris booking-baris" + (aktif ? "" : " booking-baris--selesai")}>
      <p className="booking-baris__jam angka">{formatJam(b.jam)}</p>
      <div className="baris__isi">
        <p className="baris__nama" title={b.nama}>
          {b.nama}
        </p>
        <p className="baris__meta">
          <span className="kode-booking">{b.kode}</span>
          <span className="angka">{b.jumlah_orang} orang</span>
          {b.sumber === "staf" && <span>dicatat staf</span>}
          {b.terlambat ? (
            <span className="tag tag--merah">Terlambat</span>
          ) : (
            !aktif && <span className={`tag ${KELAS_STATUS[b.status]}`}>{LABEL_STATUS_BOOKING[b.status]}</span>
          )}
        </p>
        {b.catatan && <p className="booking-baris__catatan">{b.catatan}</p>}
      </div>
      {aktif && (
        <div className="booking-baris__aksi">
          {bisaDatang && !b.terlambat && (
            <>
              <button type="button" className="tombol tombol--utama" onClick={onDudukkan}>
                Dudukkan
              </button>
              <button type="button" className="tombol tombol--garis" onClick={onAntre}>
                Masuk antrean
              </button>
            </>
          )}
          <a
            className="tombol tombol--garis tombol--ikon"
            href={b.link_wa_pelanggan}
            target="_blank"
            rel="noreferrer"
            aria-label={`Kirim pengingat WhatsApp ke ${b.nama}`}
            title="Kirim pengingat WhatsApp"
          >
            <Ikon nama="pesan" />
          </a>
          <button type="button" className="tombol tombol--hantu" onClick={onBatal}>
            Batalkan
          </button>
        </div>
      )}
    </li>
  );
}

/** Catat booking dari WhatsApp/telepon, lalu kirim link bookingnya ke tamu */
function DialogTambahBooking({ onTutup, onBerhasil }) {
  const [hasil, setHasil] = useState(null);

  if (hasil) {
    const pesan =
      `Halo ${hasil.nama}, booking kamu di Warung Pengkolan Jati sudah tercatat: ${hasil.kode}, ` +
      `${tanggalPanjang(hasil.tanggal)} pukul ${formatJam(hasil.jam)} WIB untuk ${hasil.jumlah_orang} orang. ` +
      `Mohon datang paling lambat pukul ${formatJamWib(hasil.batas_hadir)} WIB. ` +
      `Detail dan pembatalan: ${window.location.origin}${hasil.link_booking}`;
    return (
      <Dialog
        judul="Booking tercatat"
        onTutup={onTutup}
        kaki={
          <>
            <a
              className="tombol tombol--garis tombol--penuh"
              href={`https://wa.me/${hasil.no_hp}?text=${encodeURIComponent(pesan)}`}
              target="_blank"
              rel="noreferrer"
            >
              <Ikon nama="pesan" />
              Kirim link booking via WhatsApp
            </a>
            <div className="dialog__tombol">
              <button type="button" className="tombol tombol--garis" onClick={() => setHasil(null)}>
                Tambah lagi
              </button>
              {/* Fokus pindah ke sini saat tampilan berhasil muncul (formulir sudah hilang) */}
              <button type="button" className="tombol tombol--utama" onClick={onTutup} autoFocus>
                Selesai
              </button>
            </div>
          </>
        }
      >
        <div className="tambah-hasil muncul" role="status">
          <span className="kode-booking">{hasil.kode}</span>
          <div>
            <p className="tambah-hasil__nama">{hasil.nama}</p>
            <p className="teks-redup angka">
              {tanggalSedang(hasil.tanggal)}, {formatJam(hasil.jam)} · {hasil.jumlah_orang} orang
            </p>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      judul="Tambah booking"
      keterangan="Untuk booking lewat WhatsApp atau telepon. Staf boleh mencatat booking mendadak; aturan lain tetap berlaku."
      onTutup={onTutup}
      lebar="560px"
    >
      <FormBooking
        staf
        onBerhasil={(baru) => {
          setHasil(baru);
          onBerhasil(baru);
        }}
      />
    </Dialog>
  );
}

function BarisMuat() {
  return (
    <ul className="daftar" aria-busy="true" aria-label="Memuat booking">
      {[0, 1, 2].map((i) => (
        <li key={i} className="baris booking-baris">
          <span className="kerangka-muat" style={{ width: 44, height: 20 }} />
          <span className="baris__isi">
            <span className="kerangka-muat" style={{ width: "55%", height: 16 }} />
            <span className="kerangka-muat" style={{ width: "40%", height: 12, marginTop: 8 }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
