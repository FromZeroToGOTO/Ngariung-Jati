import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import MarkSumping from "./MarkSumping";
import { api, getErrorMessage } from "../lib/api";
import { ambilTokenAntrean } from "../lib/antrean";
import {
  MAKS_PESAN,
  ambilPercakapan,
  buatId,
  buatRiwayat,
  simpanPercakapan,
  tujuanTindakan,
} from "../lib/asisten";
import "./AsistenChat.css";

/**
 * Widget asisten AI untuk halaman pelanggan: tombol "Tanya asisten" di pojok kanan bawah membuka panel chat
 * (lembar bawah di HP, modal di laptop, lewat komponen Dialog).
 *
 * - Memanggil POST /public/assistant/chat lewat backend (web tidak pernah memanggil layanan AI langsung).
 * - `konteks` = { queue_token?, session_token? } milik pelanggan; kalau kosong, token antrean yang tersimpan
 *   di HP ini dipakai, supaya asisten bisa menjawab "antreanku masih lama?".
 * - Percakapan hanya disimpan di tab ini (sessionStorage), tidak disimpan di server.
 */

const SAPAAN =
  "Sampurasun! Saya asisten Warung Pengkolan Jati Cabang 2. Tanyakan soal menu, harga, jam buka, antrean, atau booking.";

const SARAN_UMUM = ["Masih ada meja kosong?", "Menu andalan apa saja?", "Jam berapa warung tutup?", "Bisa booking tempat?"];
const SARAN_ANTREAN = ["Masih lama giliranku?", "Menu andalan apa saja?", "Jam berapa warung tutup?"];

/** Batas tunggu di browser: backend menunggu AI maks 10 detik ditambah waktu membaca konteks */
const BATAS_TUNGGU_MS = 20_000;
/** Selama halaman digulir tombol pemicu transparan; kembali penuh setelah guliran berhenti selama ini */
const JEDA_BERHENTI_GULIR_MS = 400;

export default function AsistenChat({ konteks }) {
  const [terbuka, setTerbuka] = useState(false);
  const [menggulir, setMenggulir] = useState(false);

  // Transparan selama digulir supaya tombol Tambah/Lihat ulasan di belakangnya tetap terlihat
  useEffect(() => {
    let jeda;
    const saatGulir = () => {
      setMenggulir(true);
      clearTimeout(jeda);
      jeda = setTimeout(() => setMenggulir(false), JEDA_BERHENTI_GULIR_MS);
    };
    window.addEventListener("scroll", saatGulir, { passive: true });
    return () => {
      window.removeEventListener("scroll", saatGulir);
      clearTimeout(jeda);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        className={"asisten-pemicu" + (menggulir ? " asisten-pemicu--gulir" : "")}
        onClick={() => setTerbuka(true)}
        aria-haspopup="dialog"
        aria-expanded={terbuka}
      >
        <span className="asisten-pemicu__tanda" aria-hidden="true">
          <MarkSumping varian="terang" ukuran={20} />
        </span>
        <span className="asisten-pemicu__teks">Tanya asisten</span>
      </button>
      {terbuka && <PanelAsisten konteks={konteks} onTutup={() => setTerbuka(false)} />}
    </>
  );
}

function bacaKonteks(konteks) {
  const queueToken = konteks?.queue_token ?? ambilTokenAntrean();
  const sessionToken = konteks?.session_token;
  const hasil = {
    ...(queueToken && { queue_token: queueToken }),
    ...(sessionToken && { session_token: sessionToken }),
  };
  return Object.keys(hasil).length > 0 ? hasil : undefined;
}

function PanelAsisten({ konteks, onTutup }) {
  const [daftar, setDaftar] = useState(ambilPercakapan);
  const [teks, setTeks] = useState("");
  const [menunggu, setMenunggu] = useState(false);
  const inputRef = useRef(null);
  const akhirRef = useRef(null);
  const sudahGulir = useRef(false);
  const idInput = useId();
  const adaAntrean = Boolean(bacaKonteks(konteks)?.queue_token);

  useEffect(() => {
    simpanPercakapan(daftar);
  }, [daftar]);

  // Gulir ke pesan terbaru: langsung saat dibuka, halus untuk pesan baru
  useEffect(() => {
    const tanpaGerak = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    akhirRef.current?.scrollIntoView({ block: "end", behavior: sudahGulir.current && !tanpaGerak ? "smooth" : "auto" });
    sudahGulir.current = true;
  }, [daftar.length, menunggu]);

  // Kolom tumbuh mengikuti isi sampai kira-kira 5 baris
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [teks]);

  async function kirim(isiPesan, idUlang) {
    const pesan = isiPesan.trim();
    if (!pesan || menunggu) return;

    const dasar = idUlang ? daftar.filter((p) => p.id !== idUlang) : daftar;
    const milikPengguna = { id: buatId(), peran: "pengguna", isi: pesan };
    const body = { pesan, riwayat: buatRiwayat(dasar), konteks: bacaKonteks(konteks) };

    setDaftar([...dasar, milikPengguna]);
    if (!idUlang) setTeks("");
    setMenunggu(true);
    try {
      const { data } = await api.post("/public/assistant/chat", body, { timeout: BATAS_TUNGGU_MS });
      const { jawaban, tindakan } = data.data;
      setDaftar((d) => [...d, { id: buatId(), peran: "asisten", isi: jawaban, tindakan: tindakan ?? [] }]);
    } catch (error) {
      setDaftar((d) => d.map((p) => (p.id === milikPengguna.id ? { ...p, gagal: getErrorMessage(error) } : p)));
    } finally {
      setMenunggu(false);
      inputRef.current?.focus({ preventScroll: true });
    }
  }

  function mulaiUlang() {
    setDaftar([]);
    setTeks("");
    inputRef.current?.focus();
  }

  const kaki = (
    <>
      <form
        className="asisten__form"
        onSubmit={(e) => {
          e.preventDefault();
          void kirim(teks);
        }}
      >
        <label className="tak-terlihat" htmlFor={idInput}>
          Pertanyaan untuk asisten
        </label>
        <textarea
          id={idInput}
          ref={inputRef}
          className="asisten__input"
          rows={1}
          maxLength={MAKS_PESAN}
          enterKeyHint="send"
          placeholder="Tulis pertanyaan…"
          value={teks}
          onChange={(e) => setTeks(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void kirim(teks);
            }
          }}
        />
        <button
          type="submit"
          className="tombol tombol--utama asisten__kirim"
          disabled={!teks.trim() || menunggu}
          aria-label="Kirim"
        >
          <Ikon nama="kirim" ukuran={20} />
        </button>
      </form>
      <div className="asisten__catatan">
        <span>
          Obrolan tidak disimpan.
          {teks.length > MAKS_PESAN - 50 && (
            <span className="angka">
              {" "}
              {teks.length}/{MAKS_PESAN}
            </span>
          )}
        </span>
        {daftar.length > 0 && (
          <button type="button" className="tautan tautan--netral" onClick={mulaiUlang} disabled={menunggu}>
            Mulai ulang
          </button>
        )}
      </div>
    </>
  );

  return (
    <Dialog
      judul="Asisten Sumping.ai"
      keterangan="Menjawab dalam beberapa detik"
      onTutup={onTutup}
      lebar="520px"
      kelas="asisten"
      fokusAwal={inputRef}
      kaki={kaki}
    >
      <div className="asisten__log" role="log" aria-label="Percakapan dengan asisten">
        <Gelembung peran="asisten" isi={SAPAAN} />
        {daftar.map((p) => (
          <Gelembung
            key={p.id}
            {...p}
            onTutup={onTutup}
            onUlang={menunggu ? undefined : () => void kirim(p.isi, p.id)}
          />
        ))}
        {menunggu && <Mengetik />}
      </div>

      {daftar.length === 0 && !menunggu && (
        <div className="asisten__saran" role="group" aria-label="Contoh pertanyaan">
          {(adaAntrean ? SARAN_ANTREAN : SARAN_UMUM).map((saran) => (
            <button key={saran} type="button" className="asisten__chip" onClick={() => void kirim(saran)}>
              {saran}
            </button>
          ))}
        </div>
      )}
      <div ref={akhirRef} aria-hidden="true" />
    </Dialog>
  );
}

function Gelembung({ peran, isi, tindakan, gagal, onTutup, onUlang }) {
  if (peran === "pengguna") {
    return (
      <div className="asisten__baris asisten__baris--pengguna">
        <div className="asisten__tumpuk asisten__tumpuk--kanan">
          <p className={"asisten__gelembung asisten__gelembung--pengguna" + (gagal ? " asisten__gelembung--gagal" : "")}>
            {isi}
          </p>
          {gagal && (
            <div className="asisten__galat">
              <p>
                <Ikon nama="peringatan" ukuran={16} />
                <span>Tidak terkirim. {gagal}</span>
              </p>
              {onUlang && (
                <button type="button" className="tautan asisten__ulang" onClick={onUlang}>
                  <Ikon nama="ulang" ukuran={16} />
                  Coba lagi
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const tombol = (tindakan ?? []).map((t) => ({ ...t, tujuan: tujuanTindakan(t.link) })).filter((t) => t.tujuan);
  return (
    <div className="asisten__baris">
      <span className="asisten__avatar" aria-hidden="true">
        <MarkSumping varian="terang" ukuran={18} />
      </span>
      <div className="asisten__tumpuk">
        <p className="asisten__gelembung">
          <span className="tak-terlihat">Asisten: </span>
          {isi}
        </p>
        {tombol.length > 0 && (
          <div className="asisten__tindakan">
            {tombol.map(({ label, link, tujuan }) =>
              tujuan.tipe === "wa" ? (
                <a key={link} className="asisten__chip" href={tujuan.href} target="_blank" rel="noreferrer">
                  <Ikon nama="pesan" ukuran={16} />
                  {label}
                </a>
              ) : (
                <Link key={link} className="asisten__chip" to={tujuan.ke} onClick={onTutup}>
                  {label}
                  <Ikon nama="kanan" ukuran={16} />
                </Link>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Mengetik() {
  return (
    <div className="asisten__baris">
      <span className="asisten__avatar" aria-hidden="true">
        <MarkSumping varian="terang" ukuran={18} />
      </span>
      <p className="asisten__gelembung asisten__mengetik">
        <span className="tak-terlihat">Asisten sedang menulis</span>
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        <span aria-hidden="true" />
      </p>
    </div>
  );
}
