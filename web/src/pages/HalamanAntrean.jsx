import { useEffect, useState } from "react";
import KerangkaStaf from "../components/KerangkaStaf";
import {
  CONTOH_ANTREAN,
  CONTOH_MEJA,
  contohSaranMeja,
} from "../data/contohAntrean";
import "./HalamanAntrean.css";

// Dashboard penerima tamu.
// SEMENTARA memakai data contoh (src/data/contohAntrean.js) dan semua aksi hanya mengubah state lokal,
// karena endpoint /queue, /tables, dan /sessions belum dibuat di backend.

const TOLERANSI_DETIK = 5 * 60; // kontrak API: 5 menit tidak datang → dilewati
const JUMLAH_DITAMPILKAN = 5;
const KAPASITAS_MEJA_TERBESAR = 6;

// "A035" → "A-035"
const formatNomor = (nomor) => nomor.replace(/^([A-Z])(\d+)$/, "$1-$2");

function formatSisaWaktu(detik) {
  const d = Math.max(0, detik);
  return `${Math.floor(d / 60)}:${String(d % 60).padStart(2, "0")}`;
}

function formatHariJam(tanggal) {
  const hari = tanggal.toLocaleDateString("id-ID", { weekday: "long" });
  const jam = tanggal
    .toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    .replace(":", ".");
  return `${hari}, ${jam}`;
}

const teksMeja = (saran) => saran.meja.map((m) => m.nomor).join(" + ");

export default function HalamanAntrean() {
  const [sekarang, setSekarang] = useState(() => new Date());
  const [antrean, setAntrean] = useState(CONTOH_ANTREAN);
  const [meja, setMeja] = useState(CONTOH_MEJA.ringkasan);
  const [pesanInfo, setPesanInfo] = useState("");

  const dipanggil = antrean.items.find((a) => a.status === "dipanggil");
  const ditampilkan = antrean.items
    .filter((a) => a.status === "menunggu")
    .slice(0, JUMLAH_DITAMPILKAN);
  const sisaGrup = Math.max(0, antrean.ringkasan.menunggu - ditampilkan.length);
  const saran = dipanggil ? contohSaranMeja(dipanggil.jumlah_orang) : null;
  const waktuHabis = dipanggil && dipanggil.sisa_detik_toleransi <= 0;

  // Jam + hitung mundur sisa waktu hadir (tiap detik)
  useEffect(() => {
    const id = setInterval(() => {
      setSekarang(new Date());
      setAntrean((a) => ({
        ...a,
        items: a.items.map((item) =>
          item.status === "dipanggil" && item.sisa_detik_toleransi > 0
            ? { ...item, sisa_detik_toleransi: item.sisa_detik_toleransi - 1 }
            : item,
        ),
      }));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Ubah status satu antrean (nanti: PATCH /queue/:id/status atau POST /sessions)
  function ubahStatus(id, statusBaru) {
    setAntrean((a) => {
      const item = a.items.find((x) => x.id === id);
      const r = { ...a.ringkasan };
      if (item.status === "menunggu") {
        r.menunggu -= 1;
        r.total_orang_menunggu -= item.jumlah_orang;
      }
      if (item.status === "dipanggil") r.dipanggil -= 1;
      if (statusBaru === "dipanggil") r.dipanggil += 1;
      return {
        ringkasan: r,
        items: a.items.map((x) =>
          x.id === id
            ? {
                ...x,
                status: statusBaru,
                ...(statusBaru === "dipanggil" && {
                  sisa_detik_toleransi: TOLERANSI_DETIK,
                }),
              }
            : x,
        ),
      };
    });
  }

  function panggil(item) {
    if (dipanggil) {
      setPesanInfo(
        `Selesaikan dulu ${formatNomor(dipanggil.nomor)} sebelum memanggil ${formatNomor(item.nomor)}.`,
      );
      return;
    }
    setPesanInfo("");
    ubahStatus(item.id, "dipanggil");
  }

  function dudukkan(statusBaru) {
    setPesanInfo("");
    ubahStatus(dipanggil.id, statusBaru);
    const jumlahMeja = saran.meja.length;
    setMeja((m) => ({
      ...m,
      kosong: Math.max(0, m.kosong - jumlahMeja),
      terisi: m.terisi + jumlahMeja,
    }));
  }

  return (
    <KerangkaStaf judul="Antrean">
      <p className="antrean__waktu teks-redup">
        {formatHariJam(sekarang)}
        <span className="antrean__lencana-contoh">data contoh</span>
      </p>

      <section className="antrean__ringkasan" aria-label="Ringkasan">
        <div className="kartu antrean__angka">
          <strong>{antrean.ringkasan.menunggu}</strong>
          <span>grup menunggu</span>
          <small>{antrean.ringkasan.total_orang_menunggu} orang</small>
        </div>
        <div className="kartu antrean__angka antrean__angka--hijau">
          <strong>{meja.kosong}</strong>
          <span>meja kosong</span>
          <small>dari {meja.total}</small>
        </div>
        <div className="kartu antrean__angka antrean__angka--kuning">
          <strong>{meja.perlu_dibersihkan}</strong>
          <span>perlu dibersihkan</span>
          <small>meja</small>
        </div>
      </section>

      <h2 className="antrean__subjudul">Sedang dipanggil</h2>
      {dipanggil ? (
        <section className="kartu antrean__dipanggil">
          <div className="antrean__dipanggil-atas">
            <div>
              <p className="antrean__nomor-besar">{formatNomor(dipanggil.nomor)}</p>
              <p className="teks-redup">
                {dipanggil.nama} · {dipanggil.jumlah_orang} orang
              </p>
            </div>
            <p
              className={"antrean__sisa-waktu" + (waktuHabis ? " antrean__sisa-waktu--habis" : "")}
              aria-live="polite"
            >
              {waktuHabis ? "waktu habis" : formatSisaWaktu(dipanggil.sisa_detik_toleransi)}
            </p>
          </div>

          <progress
            className="antrean__bar"
            aria-label="Sisa waktu hadir"
            max={TOLERANSI_DETIK}
            value={Math.max(0, dipanggil.sisa_detik_toleransi)}
          />

          <p className="antrean__saran">
            Saran meja: <strong>{teksMeja(saran)}</strong>
            {saran.tipe === "gabung_meja" && " (gabung meja)"}
          </p>

          <div className="antrean__aksi">
            <button
              type="button"
              className="tombol tombol--utama"
              onClick={() => dudukkan("duduk")}
              disabled={waktuHabis}
            >
              Hadir
            </button>
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => dudukkan("hadir_sebagian")}
              disabled={waktuHabis}
            >
              Hadir sebagian
            </button>
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => ubahStatus(dipanggil.id, "dilewati")}
            >
              Tidak hadir
            </button>
          </div>
        </section>
      ) : (
        <p className="kartu teks-redup">
          Belum ada yang dipanggil. Tekan <strong>Panggil</strong> pada antrean di bawah.
        </p>
      )}

      <h2 className="antrean__subjudul">Berikutnya</h2>
      {pesanInfo && <output className="antrean__info">{pesanInfo}</output>}

      {ditampilkan.length === 0 ? (
        <p className="kartu teks-redup">Tidak ada antrean yang menunggu.</p>
      ) : (
        <ul className="antrean__daftar">
          {ditampilkan.map((item) => (
            <li key={item.id} className="kartu antrean__baris">
              <span className="antrean__nomor">{formatNomor(item.nomor)}</span>
              <div className="antrean__baris-isi">
                <strong>
                  {item.nama} · {item.jumlah_orang} orang
                </strong>
                <span className="teks-redup">
                  menunggu {item.menunggu_menit} menit
                  {item.jumlah_orang > KAPASITAS_MEJA_TERBESAR && (
                    <span className="antrean__lencana">gabung meja</span>
                  )}
                </span>
              </div>
              <button
                type="button"
                className="tombol tombol--garis antrean__panggil"
                onClick={() => panggil(item)}
              >
                Panggil
              </button>
            </li>
          ))}
        </ul>
      )}

      {sisaGrup > 0 && (
        <p className="antrean__sisa teks-redup">+ {sisaGrup} grup lagi</p>
      )}

      <button
        type="button"
        className="tombol tombol--garis tombol--penuh antrean__tambah"
        onClick={() => setPesanInfo("Form tambah antrean manual menyusul (POST /queue).")}
      >
        + Tambah antrean manual
      </button>
    </KerangkaStaf>
  );
}
