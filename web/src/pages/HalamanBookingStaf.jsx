import { useCallback, useEffect, useRef, useState } from "react";
import KerangkaStaf from "../components/KerangkaStaf";
import FormBooking from "../components/FormBooking";
import DialogBooking from "../components/DialogBooking";
import DialogDudukkan from "../components/DialogDudukkan";
import { useAuth } from "../context/AuthContext";
import { api, getErrorMessage } from "../lib/api";
import { formatJamWib } from "../lib/antrean";
import { LABEL_STATUS_BOOKING, formatTanggalPanjang, tanggalWib } from "../lib/booking";
import { PESAN_SESI_BERAKHIR, buatSoketStaf } from "../lib/socket";
import "./HalamanAntrean.css"; // ringkasan, form tambah, penanda "langsung"
import "./HalamanMeja.css"; // rincian dan konfirmasi di jendela booking
import "./HalamanBooking.css";

// Booking untuk penerima tamu (/penerima-tamu/booking): GET /bookings per tanggal (bawaan hari ini),
// tambah booking lewat telepon/WA (POST /bookings), dan kedatangan tamu booking lewat DialogBooking.
// Real-time: event booking:berubah (baru, dibatalkan, batal otomatis, hadir) -> data diambil ulang.

const AMBIL_ULANG_MS = 60_000;

export default function HalamanBookingStaf() {
  const { tandaiSesiBerakhir, cekSesi } = useAuth();
  const [tanggal, setTanggal] = useState(() => tanggalWib(0));
  const [data, setData] = useState(null); // { items, meta, ringkasan }
  const [galat, setGalat] = useState("");
  const [tersambung, setTersambung] = useState(false);
  const [formTerbuka, setFormTerbuka] = useState(false);
  const [pesanBaru, setPesanBaru] = useState("");
  const [idTerpilih, setIdTerpilih] = useState(null);
  const [bookingDudukkan, setBookingDudukkan] = useState(null);
  const jedaMuat = useRef(null);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/bookings", { params: { tanggal, limit: 100 } });
      setData(res.data);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, [tanggal]);

  const muatSebentarLagi = useCallback(() => {
    clearTimeout(jedaMuat.current);
    jedaMuat.current = setTimeout(() => void muat(), 300);
  }, [muat]);

  useEffect(() => {
    const socket = buatSoketStaf();
    let jedaSambung;

    socket.on("connect", () => {
      setTersambung(true);
      void muat();
    });
    socket.on("disconnect", (alasan) => {
      setTersambung(false);
      if (alasan === "io server disconnect") void cekSesi();
    });
    socket.on("connect_error", (err) => {
      setTersambung(false);
      if (err.message === PESAN_SESI_BERAKHIR) tandaiSesiBerakhir();
      else jedaSambung = setTimeout(() => socket.connect(), 3000);
    });
    socket.on("booking:berubah", muatSebentarLagi);
    socket.connect();

    const pertama = setTimeout(() => void muat(), 0);
    const pewaktu = setInterval(() => void muat(), AMBIL_ULANG_MS);

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      clearTimeout(jedaSambung);
      clearTimeout(pertama);
      clearTimeout(jedaMuat.current);
      clearInterval(pewaktu);
    };
  }, [muat, muatSebentarLagi, cekSesi, tandaiSesiBerakhir]);

  function gantiTanggal(nilai) {
    setTanggal(nilai);
    setData(null);
  }

  const items = data?.items ?? [];
  const terpilih = items.find((b) => b.id === idTerpilih) ?? null;
  const hariIni = tanggal === tanggalWib(0);

  let isi;
  if (!data) {
    isi = (
      <p className="kartu teks-redup booking__pesan-daftar" aria-live="polite">
        {galat ? "Booking belum bisa dimuat. Dicoba lagi otomatis." : "Memuat booking..."}
      </p>
    );
  } else if (items.length === 0) {
    isi = (
      <p className="kartu teks-redup booking__pesan-daftar">
        Belum ada booking untuk {hariIni ? "hari ini" : "tanggal ini"}. Pelanggan bisa booking sendiri lewat halaman
        /booking, atau tambahkan booking dari telepon/WA dengan tombol di atas.
      </p>
    );
  } else {
    isi = (
      <ul className="daftar-garis booking__daftar">
        {items.map((b) => (
          <li key={b.id}>
            <button type="button" className={`booking__baris booking__baris--${b.status}`} onClick={() => setIdTerpilih(b.id)}>
              <span className="booking__jam nomor-antrean">{formatJamWib(b.waktu_booking)}</span>
              <span className="booking__baris-isi">
                <strong>
                  {b.nama} · {b.jumlah_orang} orang
                </strong>
                <span className="teks-redup">
                  {b.kode} · {b.sumber === "staf" ? "dicatat staf" : "online"}
                </span>
                {b.catatan && <span className="booking__baris-catatan">“{b.catatan}”</span>}
              </span>
              <span className={`chip booking__status booking__status--${b.status}`}>
                {LABEL_STATUS_BOOKING[b.status] ?? b.status}
              </span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <KerangkaStaf judul="Booking">
      <section className="kartu antrean__ringkasan" aria-label="Ringkasan booking">
        <p>
          <strong>{data?.ringkasan.aktif ?? "–"}</strong> belum datang
          <small>{data ? "aktif" : " "}</small>
        </p>
        <p className="antrean__ringkasan--siap">
          <strong>{data?.ringkasan.hadir ?? "–"}</strong> sudah datang
          <small>{data ? "hadir" : " "}</small>
        </p>
        <p>
          <strong>{data ? `${data.ringkasan.kuota_terpakai}/${data.ringkasan.kuota_maks}` : "–"}</strong> kuota
          <small>{data ? "terpakai" : " "}</small>
        </p>
      </section>

      <div className="booking__tanggal-staf">
        <div className="field">
          <label htmlFor="tanggal-booking-staf">Tanggal</label>
          <input id="tanggal-booking-staf" type="date" value={tanggal} onChange={(e) => gantiTanggal(e.target.value)} />
        </div>
        {!hariIni && (
          <button type="button" className="tombol tombol--garis" onClick={() => gantiTanggal(tanggalWib(0))}>
            Hari ini
          </button>
        )}
      </div>
      <p className="antrean__waktu teks-redup">
        {formatTanggalPanjang(tanggal)}
        <span className={"antrean__langsung" + (tersambung ? " antrean__langsung--aktif" : "")}>
          <span aria-hidden="true" />
          {tersambung ? "langsung" : "menyambungkan..."}
        </span>
      </p>

      {galat && data && (
        <p className="pesan-error antrean__galat" role="alert">
          {galat}
        </p>
      )}
      {pesanBaru && (
        <p className="dialog__saran booking__pesan-baru" role="status">
          {pesanBaru}
        </p>
      )}

      {formTerbuka ? (
        <div className="booking__form-staf">
          <FormBooking
            staf
            onTutup={() => setFormTerbuka(false)}
            onBerhasil={(b) => {
              setFormTerbuka(false);
              setPesanBaru(`Booking ${b.kode} atas nama ${b.nama} tersimpan. Kirim pengingat lewat WhatsApp dari daftar.`);
              void muat();
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          className="tombol tombol--garis tombol--penuh antrean__tambah"
          onClick={() => {
            setPesanBaru("");
            setFormTerbuka(true);
          }}
        >
          + Tambah booking (telepon/WA)
        </button>
      )}

      <h2 className="antrean__subjudul">
        Daftar booking {data && `(${data.meta.total})`}
        <small>urut jam datang</small>
      </h2>
      {isi}

      {terpilih && (
        <DialogBooking
          booking={terpilih}
          onTutup={() => setIdTerpilih(null)}
          onBerubah={() => {
            setIdTerpilih(null);
            void muat();
          }}
          onDudukkan={(b) => {
            setIdTerpilih(null);
            setBookingDudukkan(b);
          }}
        />
      )}

      {bookingDudukkan && (
        <DialogDudukkan
          booking={bookingDudukkan}
          onTutup={() => setBookingDudukkan(null)}
          onSelesai={() => {
            setBookingDudukkan(null);
            void muat();
          }}
        />
      )}
    </KerangkaStaf>
  );
}
