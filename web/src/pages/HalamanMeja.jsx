import { useCallback, useEffect, useRef, useState } from "react";
import KerangkaStaf from "../components/KerangkaStaf";
import DialogDudukkan from "../components/DialogDudukkan";
import DialogMeja from "../components/DialogMeja";
import { useAuth } from "../context/AuthContext";
import { api, getErrorMessage } from "../lib/api";
import { LABEL_STATUS_MEJA, durasiMenit } from "../lib/meja";
import { PESAN_SESI_BERAKHIR, buatSoketStaf } from "../lib/socket";
import "./HalamanAntrean.css"; // ringkasan dan penanda "langsung" sama dengan dashboard antrean
import "./HalamanMeja.css";

// Manajemen meja penerima tamu: grid semua meja (indoor dan saung) dengan statusnya.
// Data: GET /tables + GET /sessions/active. Aksi (lewat DialogMeja): PATCH /sessions/:id/finish,
// PATCH /tables/:id/status, dan mendudukkan tamu langsung (DialogDudukkan, POST /sessions).
// Real-time: event meja:berubah -> data diambil ulang (event = kabar, REST = sumber kebenaran).

const AMBIL_ULANG_MS = 30_000; // cadangan kalau sambungan real-time putus
const AREA = [
  { kunci: "indoor", judul: "Indoor" },
  { kunci: "saung", judul: "Saung" },
];

export default function HalamanMeja() {
  const { tandaiSesiBerakhir, cekSesi } = useAuth();
  const [meja, setMeja] = useState(null); // { items, ringkasan }
  const [kunjungan, setKunjungan] = useState([]);
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [galat, setGalat] = useState("");
  const [tersambung, setTersambung] = useState(false);
  const [idTerpilih, setIdTerpilih] = useState(null);
  const [mejaDudukkan, setMejaDudukkan] = useState(null);
  const jedaMuat = useRef(null);

  const muat = useCallback(async () => {
    try {
      const [resMeja, resKunjungan] = await Promise.all([api.get("/tables"), api.get("/sessions/active")]);
      setMeja(resMeja.data.data);
      setKunjungan(resKunjungan.data.data.items);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  // Banyak kabar berdekatan (misalnya gabung 3 meja selesai sekaligus) cukup diambil ulang sekali
  const muatSebentarLagi = useCallback(() => {
    clearTimeout(jedaMuat.current);
    jedaMuat.current = setTimeout(() => void muat(), 300);
  }, [muat]);

  useEffect(() => {
    const socket = buatSoketStaf();
    let jedaSambung;

    socket.on("connect", () => {
      setTersambung(true);
      void muat(); // kabar yang terlewat selama terputus tidak dikirim ulang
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
    socket.on("meja:berubah", muatSebentarLagi);
    socket.connect();

    const pertama = setTimeout(() => void muat(), 0);
    const pewaktu = setInterval(() => void muat(), AMBIL_ULANG_MS);
    const menit = setInterval(() => setSekarang(Date.now()), 30_000); // lama duduk diperbarui

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      clearTimeout(jedaSambung);
      clearTimeout(pertama);
      clearTimeout(jedaMuat.current);
      clearInterval(pewaktu);
      clearInterval(menit);
    };
  }, [muat, muatSebentarLagi, cekSesi, tandaiSesiBerakhir]);

  // Kunjungan aktif per id meja (meja utama dan meja gabungannya menunjuk ke kunjungan yang sama)
  const kunjunganPerMeja = new Map();
  for (const k of kunjungan) for (const m of k.meja) kunjunganPerMeja.set(m.id, k);

  const items = meja?.items ?? [];
  const nomorMeja = new Map(items.map((m) => [m.id, m.nomor]));
  const terpilih = items.find((m) => m.id === idTerpilih) ?? null;

  let isi;
  if (!meja) {
    isi = (
      <p className="kartu teks-redup meja__pesan" aria-live="polite">
        {galat ? "Data meja belum bisa dimuat. Dicoba lagi otomatis tiap 30 detik." : "Memuat meja..."}
      </p>
    );
  } else if (items.length === 0) {
    isi = (
      <p className="kartu teks-redup meja__pesan">
        Belum ada meja aktif. Meja ditambahkan oleh manager lewat data awal (seed) di backend.
      </p>
    );
  } else {
    isi = AREA.map(({ kunci, judul }) => {
      const mejaArea = items.filter((m) => m.area === kunci);
      if (mejaArea.length === 0) return null;
      const kosong = mejaArea.filter((m) => m.status === "kosong").length;
      return (
        <section key={kunci} className="meja__area" aria-labelledby={`area-${kunci}`}>
          <h2 id={`area-${kunci}`} className="meja__judul-area">
            {judul}
            <small>
              {kosong} dari {mejaArea.length} meja kosong
            </small>
          </h2>
          <ul className="meja__grid">
            {mejaArea.map((m) => {
              const k = kunjunganPerMeja.get(m.id);
              return (
                <li key={m.id}>
                  <button type="button" className={`meja__petak meja__petak--${m.status}`} onClick={() => setIdTerpilih(m.id)}>
                    <span className="meja__nomor nomor-antrean">{m.nomor}</span>
                    <span className="meja__kursi">{m.kapasitas} kursi</span>
                    <span className="meja__status">{LABEL_STATUS_MEJA[m.status]}</span>
                    {m.status === "terisi" && k && (
                      <span className="meja__info">
                        {m.gabung_dengan
                          ? `gabung ${nomorMeja.get(m.gabung_dengan) ?? ""}`
                          : `${k.jumlah_orang} org · ${durasiMenit(k.waktu_duduk, sekarang)} mnt`}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      );
    });
  }

  return (
    <KerangkaStaf judul="Meja">
      <section className="kartu antrean__ringkasan meja__ringkasan" aria-label="Ringkasan meja">
        <p className="meja__ringkasan--kosong">
          <strong>{meja?.ringkasan.kosong ?? "–"}</strong> kosong
          <small>{meja ? `dari ${meja.ringkasan.total} meja` : " "}</small>
        </p>
        <p className="meja__ringkasan--terisi">
          <strong>{meja?.ringkasan.terisi ?? "–"}</strong> terisi
          <small>{meja ? `${kunjungan.length} grup tamu` : " "}</small>
        </p>
        <p className={meja?.ringkasan.perlu_dibersihkan > 0 ? "antrean__ringkasan--kuning" : undefined}>
          <strong>{meja?.ringkasan.perlu_dibersihkan ?? "–"}</strong> perlu dibersihkan
          <small>{meja ? "ketuk meja jika sudah bersih" : " "}</small>
        </p>
      </section>

      <p className="meja__keterangan teks-redup">
        Ketuk meja untuk mendudukkan tamu, menyelesaikan kunjungan, atau menandai meja sudah bersih.
        <span className={"antrean__langsung" + (tersambung ? " antrean__langsung--aktif" : "")}>
          <span aria-hidden="true" />
          {tersambung ? "langsung" : "menyambungkan..."}
        </span>
      </p>

      {galat && meja && (
        <p className="pesan-error meja__pesan" role="alert">
          {galat}
        </p>
      )}

      {isi}

      {terpilih && (
        <DialogMeja
          meja={terpilih}
          kunjungan={kunjunganPerMeja.get(terpilih.id) ?? null}
          nomorMeja={nomorMeja}
          sekarang={sekarang}
          onTutup={() => setIdTerpilih(null)}
          onBerubah={() => {
            setIdTerpilih(null);
            void muat();
          }}
          onDudukkan={(m) => {
            setIdTerpilih(null);
            setMejaDudukkan(m);
          }}
        />
      )}

      {mejaDudukkan && (
        <DialogDudukkan
          mejaAwal={mejaDudukkan}
          onTutup={() => setMejaDudukkan(null)}
          onSelesai={() => {
            setMejaDudukkan(null);
            void muat();
          }}
        />
      )}
    </KerangkaStaf>
  );
}
