import { useCallback, useEffect, useRef, useState } from "react";
import KerangkaStaf from "../components/KerangkaStaf";
import DialogDudukkan from "../components/DialogDudukkan";
import FormTambahAntrean from "../components/FormTambahAntrean";
import { useAuth } from "../context/AuthContext";
import { api, getErrorMessage } from "../lib/api";
import { PESAN_SESI_BERAKHIR, buatSoketStaf } from "../lib/socket";
import "./HalamanAntrean.css";

// Dashboard antrean penerima tamu (layar HP).
// Data: GET /queue + GET /tables. Aksi: PATCH /queue/:id/status, POST /sessions (lewat DialogDudukkan),
// POST /queue (FormTambahAntrean). Real-time: event antrean:berubah / meja:berubah -> data diambil ulang.
// Antrean yang tidak datang dalam 5 menit dilewati otomatis oleh backend (pengecek berkala).

const KAPASITAS_MEJA_TERBESAR = 6;
const AMBIL_ULANG_MS = 30_000; // cadangan kalau sambungan real-time putus

function formatHariJam(tanggal) {
  const hari = tanggal.toLocaleDateString("id-ID", { weekday: "long" });
  const jam = tanggal.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
  return `${hari}, ${jam}`;
}

const formatDetik = (detik) => `${Math.floor(detik / 60)}:${String(detik % 60).padStart(2, "0")}`;

export default function HalamanAntrean() {
  const { tandaiSesiBerakhir, cekSesi } = useAuth();
  const [antrean, setAntrean] = useState(null); // { items, ringkasan }
  const [meja, setMeja] = useState(null); // ringkasan meja
  const [dimuatPada, setDimuatPada] = useState(() => Date.now());
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [galat, setGalat] = useState("");
  const [tersambung, setTersambung] = useState(false);
  const [sedangProses, setSedangProses] = useState(null); // id antrean yang sedang diproses
  const [formTerbuka, setFormTerbuka] = useState(false);
  const [dialog, setDialog] = useState(null); // { antrean, sebagian }
  const jedaMuat = useRef(null);

  const muat = useCallback(async () => {
    try {
      const [resAntrean, resMeja] = await Promise.all([api.get("/queue"), api.get("/tables")]);
      setAntrean(resAntrean.data.data);
      setMeja(resMeja.data.data.ringkasan);
      setDimuatPada(Date.now());
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  // Banyak kabar berdekatan (misalnya 3 meja berubah sekaligus) cukup diambil ulang sekali
  const muatSebentarLagi = useCallback(() => {
    clearTimeout(jedaMuat.current);
    jedaMuat.current = setTimeout(() => void muat(), 300);
  }, [muat]);

  // Real-time + ambil ulang berkala sebagai cadangan
  useEffect(() => {
    const socket = buatSoketStaf();
    let jedaSambung;

    socket.on("connect", () => {
      setTersambung(true);
      void muat(); // kabar yang terlewat selama terputus tidak dikirim ulang
    });
    socket.on("disconnect", (alasan) => {
      setTersambung(false);
      if (alasan === "io server disconnect") void cekSesi(); // tiket kedaluwarsa saat tersambung
    });
    socket.on("connect_error", (err) => {
      setTersambung(false);
      if (err.message === PESAN_SESI_BERAKHIR) tandaiSesiBerakhir();
      else jedaSambung = setTimeout(() => socket.connect(), 3000);
    });
    socket.on("antrean:berubah", muatSebentarLagi);
    socket.on("meja:berubah", muatSebentarLagi);
    socket.connect();

    const pertama = setTimeout(() => void muat(), 0);
    const pewaktu = setInterval(() => void muat(), AMBIL_ULANG_MS);
    const detik = setInterval(() => setSekarang(Date.now()), 1000);

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      clearTimeout(jedaSambung);
      clearTimeout(pertama);
      clearTimeout(jedaMuat.current);
      clearInterval(pewaktu);
      clearInterval(detik);
    };
  }, [muat, muatSebentarLagi, cekSesi, tandaiSesiBerakhir]);

  async function ubahStatus(item, status, konfirmasi) {
    if (konfirmasi && !window.confirm(konfirmasi)) return;
    setSedangProses(item.id);
    try {
      await api.patch(`/queue/${item.id}/status`, { status });
      await muat();
    } catch (error) {
      setGalat(getErrorMessage(error));
      await muat();
    } finally {
      setSedangProses(null);
    }
  }

  const items = antrean?.items ?? [];
  const dipanggil = items.filter((i) => i.status === "dipanggil");
  const hadirSebagian = items.filter((i) => i.status === "hadir_sebagian");
  const menunggu = items.filter((i) => i.status === "menunggu");
  const berlalu = Math.floor((sekarang - dimuatPada) / 1000);

  return (
    <KerangkaStaf judul="Antrean">
      {/* Satu panel ringkas, bukan deretan kotak statistik: angka ini hanya membantu memutuskan,
          yang utama tetap karcis "Sedang dipanggil" di bawah */}
      <section className="kartu antrean__ringkasan" aria-label="Ringkasan">
        <p>
          <strong>{antrean?.ringkasan.menunggu ?? "–"}</strong> grup menunggu
          <small>{antrean ? `${antrean.ringkasan.total_orang_menunggu} orang` : "\u00a0"}</small>
        </p>
        <p className="antrean__ringkasan--siap">
          <strong>{meja?.kosong ?? "–"}</strong> meja kosong
          <small>{meja ? `dari ${meja.total} meja` : "\u00a0"}</small>
        </p>
        <p className={meja?.perlu_dibersihkan > 0 ? "antrean__ringkasan--kuning" : undefined}>
          <strong>{meja?.perlu_dibersihkan ?? "–"}</strong> perlu dibersihkan
          <small>{meja ? "meja" : "\u00a0"}</small>
        </p>
      </section>

      <p className="antrean__waktu teks-redup">
        {formatHariJam(new Date(sekarang))}
        <span className={"antrean__langsung" + (tersambung ? " antrean__langsung--aktif" : "")}>
          <span aria-hidden="true" />
          {tersambung ? "langsung" : "menyambungkan..."}
        </span>
      </p>

      {galat && (
        <p className="pesan-error antrean__galat" role="alert">
          {galat}
        </p>
      )}

      {formTerbuka ? (
        <FormTambahAntrean onTutup={() => setFormTerbuka(false)} />
      ) : (
        <button
          type="button"
          className="tombol tombol--garis tombol--penuh antrean__tambah"
          onClick={() => setFormTerbuka(true)}
        >
          + Tambah antrean manual
        </button>
      )}

      {/* Sebelum data pertama datang: "memuat", bukan "kosong" (supaya tidak dikira tidak ada antrean) */}
      {antrean ? (
        <>
          {/* ---------- Sedang dipanggil ---------- */}
          <h2 className="antrean__subjudul">Sedang dipanggil {dipanggil.length > 0 && `(${dipanggil.length})`}</h2>
          {dipanggil.length === 0 ? (
            <p className="kartu teks-redup">
              Belum ada yang dipanggil. Tekan <strong>Panggil</strong> pada antrean di bawah.
            </p>
          ) : (
            <div className="antrean__daftar">
              {dipanggil.map((item) => {
                const sisa = Math.max(0, (item.sisa_detik_toleransi ?? 0) - berlalu);
                const proses = sedangProses === item.id;
                return (
                  // Karcis: nomor di bagian atas, aksi di bawah garis sobekan
                  <section key={item.id} className="karcis antrean__dipanggil" aria-label={`Dipanggil ${item.nomor}`}>
                    <div className="antrean__dipanggil-atas">
                      <div>
                        <p className="karcis__label">Nomor dipanggil</p>
                        <p className="antrean__nomor-besar nomor-antrean">{item.nomor}</p>
                        <p className="antrean__siapa">
                          {item.nama} · {item.jumlah_orang} orang
                          {item.sumber === "booking" && <span className="chip chip--kuning antrean__chip">booking</span>}
                        </p>
                      </div>
                      <p className={"antrean__sisa-waktu" + (sisa === 0 ? " antrean__sisa-waktu--habis" : "")}>
                        <small>{sisa === 0 ? "batas hadir" : "sisa waktu hadir"}</small>
                        <strong>{sisa === 0 ? "habis" : formatDetik(sisa)}</strong>
                      </p>
                    </div>
                    <progress className="antrean__bar" aria-label="Sisa waktu hadir" max={300} value={Math.min(sisa, 300)} />
                    <p className="antrean__catatan-waktu teks-redup">
                      Kalau waktu habis, antrean dilewati otomatis.
                    </p>
                    <div className="karcis__sobek" aria-hidden="true" />

                    <div className="antrean__aksi">
                      <button
                        type="button"
                        className="tombol tombol--utama"
                        onClick={() => setDialog({ antrean: item, sebagian: false })}
                        disabled={proses}
                      >
                        Hadir
                      </button>
                      <button
                        type="button"
                        className="tombol tombol--garis"
                        onClick={() => setDialog({ antrean: item, sebagian: true })}
                        disabled={proses || item.jumlah_orang < 2}
                      >
                        Hadir sebagian
                      </button>
                      <button
                        type="button"
                        className="tombol tombol--lembut"
                        onClick={() => ubahStatus(item, "dilewati", `Tandai ${item.nomor} tidak hadir? Antrean akan dilewati.`)}
                        disabled={proses}
                      >
                        Tidak hadir
                      </button>
                    </div>
                    <div className="antrean__aksi-kecil">
                      <a href={item.link_wa_pelanggan} target="_blank" rel="noreferrer">
                        Kabari via WhatsApp
                      </a>
                      <button type="button" onClick={() => ubahStatus(item, "menunggu")} disabled={proses}>
                        Batal panggil
                      </button>
                    </div>
                  </section>
                );
              })}
            </div>
          )}

          {/* ---------- Hadir sebagian ---------- */}
          {hadirSebagian.length > 0 && (
            <>
              <h2 className="antrean__subjudul">Menunggu sisa grup ({hadirSebagian.length})</h2>
              <ul className="daftar-garis">
                {hadirSebagian.map((item) => (
                  <li key={item.id} className="antrean__baris">
                    <span className="antrean__nomor nomor-antrean">{item.nomor}</span>
                    <div className="antrean__baris-isi">
                      <strong>{item.nama}</strong>
                      <span className="teks-redup">
                        {item.jumlah_hadir} dari {item.jumlah_orang} orang sudah duduk
                      </span>
                    </div>
                    <button
                      type="button"
                      className="tombol tombol--lembut antrean__panggil"
                      onClick={() => ubahStatus(item, "duduk")}
                      disabled={sedangProses === item.id}
                    >
                      Sisa datang
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* ---------- Berikutnya ---------- */}
          <h2 className="antrean__subjudul">
            Berikutnya {menunggu.length > 0 && `(${menunggu.length})`}
            <small>walk-in dulu, lalu booking</small>
          </h2>
          {menunggu.length === 0 ? (
            <p className="kartu teks-redup">
              Tidak ada antrean yang menunggu. Pelanggan baru masuk lewat QR di pintu, atau tambahkan lewat{" "}
              <strong>Tambah antrean manual</strong>.
            </p>
          ) : (
            <ul className="daftar-garis">
              {menunggu.map((item) => (
                <li key={item.id} className="antrean__baris">
                  <span className="antrean__posisi" aria-label={`Posisi ${item.posisi}`}>
                    {item.posisi}
                  </span>
                  <span className="antrean__nomor nomor-antrean">{item.nomor}</span>
                  <div className="antrean__baris-isi">
                    <strong>
                      {item.nama} · {item.jumlah_orang} orang
                    </strong>
                    <span className="teks-redup">
                      menunggu {item.menunggu_menit} menit
                    </span>
                    {(item.sumber === "booking" || item.jumlah_orang > KAPASITAS_MEJA_TERBESAR) && (
                      <span className="antrean__chips">
                        {item.sumber === "booking" && <span className="chip chip--kuning">booking</span>}
                        {item.jumlah_orang > KAPASITAS_MEJA_TERBESAR && <span className="chip">gabung meja</span>}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="tombol tombol--utama antrean__panggil"
                    onClick={() => ubahStatus(item, "dipanggil")}
                    disabled={sedangProses === item.id}
                  >
                    Panggil
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="kartu teks-redup antrean__memuat" aria-live="polite">
          {galat ? "Antrean belum bisa dimuat. Dicoba lagi otomatis tiap 30 detik." : "Memuat antrean..."}
        </p>
      )}

      {dialog && (
        <DialogDudukkan
          antrean={dialog.antrean}
          sebagian={dialog.sebagian}
          onTutup={() => setDialog(null)}
          onSelesai={() => {
            setDialog(null);
            void muat();
          }}
        />
      )}
    </KerangkaStaf>
  );
}
