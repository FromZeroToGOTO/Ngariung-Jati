import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AngkaKartu, Kosong } from "../components/DasborStaf";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import UlasanMenuManager from "../components/UlasanMenuManager";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import { formatTanggal, formatWaktuWib, hariIniWib, mundurHari } from "../lib/tanggal";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanSurvei.css";

// Survei pelanggan untuk manager (/manager/survei): GET /surveys (daftar + ringkasan, kontrak kelompok I).
// Ringkasan dihitung dari seluruh periode; filter rating/sentimen/kategori hanya menyaring daftar.
// Real-time: survei:baru -> toast + ambil ulang, lalu sekali lagi setelah analisis AI (paling lama 10 detik).
// Dua tab: "Survei tempat" (bawaan) dan "Ulasan menu" (?tab=menu, komponen UlasanMenuManager). Periode dipakai bersama.

const LABEL_SENTIMEN = {
  positif: "Positif",
  campuran: "Campuran",
  negatif: "Negatif",
  belum_dianalisis: "Belum dianalisis",
  tanpa_komentar: "Tanpa komentar",
};
const LABEL_KATEGORI = {
  rasa_makanan: "Rasa makanan",
  waktu_tunggu: "Waktu tunggu",
  pelayanan: "Pelayanan",
  harga: "Harga",
  suasana_tempat: "Suasana tempat",
  fasilitas_kebersihan: "Fasilitas & kebersihan",
  lokasi_akses: "Lokasi & akses",
  lainnya: "Lainnya",
};
/** Urutan polaritas di bilah sentimen dan legendanya: positif | campuran (netral) | negatif */
const URUTAN_SENTIMEN = ["positif", "campuran", "negatif"];
const PRESET_HARI = [7, 30, 90];
const PER_MUAT = 20;
const MAKS_DIMUAT = 100;
const ASPEK_BURUK = 3.5;

const satuDesimal = (n) => (n === null || n === undefined ? "–" : n.toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const persen = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const rentangPreset = (hari) => {
  const sampai = hariIniWib();
  return { dari: mundurHari(sampai, hari - 1), sampai, preset: hari };
};

/** Baris filter periode: berlaku untuk ringkasan dan daftar */
function PilihPeriode({ periode, onUbah }) {
  const idDari = useId();
  const idSampai = useId();
  const hariIni = hariIniWib();
  return (
    <div className="periode-survei" role="group" aria-label="Periode">
      <div className="periode-survei__preset">
        {PRESET_HARI.map((hari) => (
          <button key={hari} type="button" aria-pressed={periode.preset === hari} onClick={() => onUbah(rentangPreset(hari))}>
            {hari} hari
          </button>
        ))}
      </div>
      <div className="periode-survei__tanggal">
        <div className="isian-kecil">
          <label htmlFor={idDari}>Dari</label>
          <input
            id={idDari}
            type="date"
            value={periode.dari}
            max={periode.sampai}
            onChange={(e) => e.target.value && onUbah({ ...periode, dari: e.target.value, preset: null })}
          />
        </div>
        <div className="isian-kecil">
          <label htmlFor={idSampai}>Sampai</label>
          <input
            id={idSampai}
            type="date"
            value={periode.sampai}
            min={periode.dari}
            max={hariIni}
            onChange={(e) => e.target.value && onUbah({ ...periode, sampai: e.target.value, preset: null })}
          />
        </div>
      </div>
    </div>
  );
}

/** Distribusi bintang 5 -> 1: daftar meter, satu baris per bintang (warna amber ordinal, makin tua makin tinggi) */
function KartuDistribusi({ ringkasan }) {
  return (
    <section className="kartu grafik-survei" aria-labelledby="judul-distribusi">
      <h2 id="judul-distribusi" className="grafik-survei__judul">
        Sebaran bintang
      </h2>
      <ul className="meter-survei">
        {[5, 4, 3, 2, 1].map((n) => {
          const jumlah = ringkasan.distribusi_rating[n] ?? 0;
          const bagian = persen(jumlah, ringkasan.jumlah);
          return (
            <li key={n} className="meter-survei__baris">
              <span className="meter-survei__nama angka">
                {n} <Ikon nama="bintang" ukuran={14} label="bintang" />
              </span>
              <span className="meter-survei__jalur" aria-hidden="true">
                <span className={`meter-survei__isi meter-survei__isi--bintang-${n}`} style={{ width: `${bagian}%` }} />
              </span>
              <span className="meter-survei__angka angka">
                {jumlah} <span className="teks-redup">· {bagian}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Sentimen komentar: bilah tersegmen tipis (tanpa teks) + daftar dengan angka; dua keadaan tanpa sentimen di bawahnya */
function KartuSentimen({ ringkasan }) {
  const { sentimen } = ringkasan;
  const dianalisis = URUTAN_SENTIMEN.reduce((s, k) => s + sentimen[k], 0);
  const keterangan = URUTAN_SENTIMEN.map((k) => `${LABEL_SENTIMEN[k]} ${sentimen[k]} (${persen(sentimen[k], dianalisis)}%)`).join(", ");
  return (
    <section className="kartu grafik-survei" aria-labelledby="judul-sentimen">
      <h2 id="judul-sentimen" className="grafik-survei__judul">
        Sentimen komentar
      </h2>
      {dianalisis === 0 ? (
        <p className="teks-redup">Belum ada komentar yang selesai dianalisis.</p>
      ) : (
        <>
          <div className="bilah-sentimen" role="img" aria-label={`Sentimen ${dianalisis} komentar: ${keterangan}`}>
            {URUTAN_SENTIMEN.filter((k) => sentimen[k] > 0).map((k) => (
              <span
                key={k}
                className={`bilah-sentimen__bagian sentimen--${k}`}
                style={{ flexGrow: sentimen[k] }}
                title={`${LABEL_SENTIMEN[k]}: ${sentimen[k]} komentar (${persen(sentimen[k], dianalisis)}%)`}
              />
            ))}
          </div>
          <ul className="legenda-sentimen">
            {URUTAN_SENTIMEN.map((k) => (
              <li key={k}>
                <span className={`titik-sentimen sentimen--${k}`} aria-hidden="true" />
                <span>{LABEL_SENTIMEN[k]}</span>
                <span className="angka">
                  {sentimen[k]} <span className="teks-redup">· {persen(sentimen[k], dianalisis)}%</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="grafik-survei__catatan teks-redup angka">
        Dari {dianalisis} komentar yang dianalisis AI. Belum dianalisis {sentimen.belum_dianalisis} · tanpa komentar{" "}
        {sentimen.tanpa_komentar}.
      </p>
    </section>
  );
}

/** Topik yang paling sering dibahas: daftar meter, terbanyak di atas, satu warna (kategori bukan urutan) */
function KartuKategori({ ringkasan }) {
  const dianalisis = ringkasan.sentimen.positif + ringkasan.sentimen.campuran + ringkasan.sentimen.negatif;
  return (
    <section className="kartu grafik-survei" aria-labelledby="judul-kategori">
      <h2 id="judul-kategori" className="grafik-survei__judul">
        Yang paling sering dibahas
      </h2>
      {ringkasan.kategori_teratas.length === 0 ? (
        <p className="teks-redup">Belum ada topik dari komentar.</p>
      ) : (
        <ul className="meter-survei">
          {ringkasan.kategori_teratas.map(({ kategori, jumlah }) => {
            const bagian = persen(jumlah, dianalisis);
            return (
              <li key={kategori} className="meter-survei__baris meter-survei__baris--lebar">
                <span className="meter-survei__nama">{LABEL_KATEGORI[kategori] ?? kategori}</span>
                <span className="meter-survei__jalur" aria-hidden="true">
                  <span className="meter-survei__isi meter-survei__isi--kategori" style={{ width: `${Math.min(100, bagian)}%` }} />
                </span>
                <span className="meter-survei__angka angka">
                  {jumlah} <span className="teks-redup">· {bagian}%</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="grafik-survei__catatan teks-redup">Persen dari komentar yang dianalisis; satu komentar bisa membahas beberapa topik.</p>
    </section>
  );
}

function ItemSurvei({ s }) {
  const aspek = [
    ["Rasa", s.rating_rasa],
    ["Waktu tunggu", s.rating_waktu_tunggu],
    ["Pelayanan", s.rating_pelayanan],
  ].filter(([, nilai]) => nilai);
  return (
    <li className="kartu item-survei">
      <div className="item-survei__kepala">
        <span className="item-survei__bintang" role="img" aria-label={`${s.rating} dari 5 bintang`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Ikon key={n} nama="bintang" ukuran={18} className={n <= s.rating ? "item-survei__bintang-isi" : undefined} />
          ))}
        </span>
        <span className="teks-redup angka">
          {s.meja.length > 0 && <>Meja {s.meja.join(" + ")} · </>}
          {formatWaktuWib(s.waktu)}
        </span>
      </div>
      {s.komentar ? <p className="item-survei__komentar">{s.komentar}</p> : <p className="teks-redup">Tanpa komentar</p>}
      {(s.sentimen || s.status_analisis === "menunggu" || s.status_analisis === "gagal" || s.kategori?.length > 0) && (
        <div className="item-survei__label">
          {s.sentimen && (
            <span className="chip-survei">
              <span className={`titik-sentimen sentimen--${s.sentimen}`} aria-hidden="true" />
              {LABEL_SENTIMEN[s.sentimen]}
            </span>
          )}
          {s.status_analisis === "menunggu" && <span className="chip-survei">Menunggu analisis AI</span>}
          {s.status_analisis === "gagal" && <span className="chip-survei">Analisis AI gagal</span>}
          {(s.kategori ?? []).map((k) => (
            <span key={k} className="chip-survei chip-survei--topik">
              {LABEL_KATEGORI[k] ?? k}
            </span>
          ))}
        </div>
      )}
      {aspek.length > 0 && (
        <p className="item-survei__aspek teks-redup angka">{aspek.map(([nama, nilai]) => `${nama} ${nilai}`).join(" · ")}</p>
      )}
    </li>
  );
}

export default function HalamanSurvei() {
  const { tampilkan } = useToast();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "menu" ? "menu" : "survei";
  const [periode, setPeriode] = useState(() => rentangPreset(7));
  const [saring, setSaring] = useState({ rating: "", sentimen: "", kategori: "" });
  const [jumlahDimuat, setJumlahDimuat] = useState(PER_MUAT);
  const [data, setData] = useState(null);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState("");
  const urutan = useRef(0);
  const jedaAnalisis = useRef(null);
  const idRating = useId();
  const idSentimen = useId();
  const idKategori = useId();

  const muat = useCallback(async () => {
    const ke = ++urutan.current;
    setMemuat(true);
    try {
      const params = { dari: periode.dari, sampai: periode.sampai, limit: Math.min(MAKS_DIMUAT, jumlahDimuat) };
      for (const [kunci, nilai] of Object.entries(saring)) if (nilai) params[kunci] = nilai;
      const { data: jawaban } = await api.get("/surveys", { params });
      // Jawaban lama (filter sudah berganti) diabaikan
      if (ke !== urutan.current) return;
      setData(jawaban.data);
      setGalat("");
    } catch (error) {
      if (ke === urutan.current) setGalat(getErrorMessage(error));
    } finally {
      if (ke === urutan.current) setMemuat(false);
    }
  }, [periode, saring, jumlahDimuat]);

  const muatSebentarLagi = useMuatOtomatis(muat);
  const tersambung = useSoketStaf(
    {
      "survei:baru": (isi) => {
        const meja = isi.meja.length ? ` dari meja ${isi.meja.join(" + ")}` : "";
        tampilkan(`Survei baru${meja}: ${isi.rating} bintang`, "info");
        muatSebentarLagi();
        // Hasil analisis AI menyusul (batas 10 detik di backend)
        clearTimeout(jedaAnalisis.current);
        jedaAnalisis.current = setTimeout(muatSebentarLagi, 12_000);
      },
    },
    () => void muat(),
  );

  useEffect(() => () => clearTimeout(jedaAnalisis.current), []);

  function ubahPeriode(baru) {
    setPeriode(baru);
    setJumlahDimuat(PER_MUAT);
  }

  function ubahSaring(kunci, nilai) {
    setSaring((lama) => ({ ...lama, [kunci]: nilai }));
    setJumlahDimuat(PER_MUAT);
  }

  const r = data?.ringkasan;
  const adaSaring = Object.values(saring).some(Boolean);
  const aspekKartu = [
    ["Rasa makanan", r?.rata_rata_aspek.rasa],
    ["Waktu tunggu", r?.rata_rata_aspek.waktu_tunggu],
    ["Pelayanan", r?.rata_rata_aspek.pelayanan],
  ];

  return (
    <KerangkaStaf
      judul="Survei pelanggan"
      keterangan={
        <>
          <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>{tersambung ? "Tersambung" : "Menyambungkan"}</span>
          <span className="angka">
            {formatTanggal(periode.dari, { tahun: periode.dari.slice(0, 4) !== periode.sampai.slice(0, 4) })} –{" "}
            {formatTanggal(periode.sampai)}
          </span>
        </>
      }
    >
      <div className="tab-survei" role="tablist" aria-label="Survei tempat dan ulasan menu">
        <button type="button" role="tab" aria-selected={tab === "survei"} onClick={() => setParams({}, { replace: true })}>
          Survei tempat
        </button>
        <button type="button" role="tab" aria-selected={tab === "menu"} onClick={() => setParams({ tab: "menu" }, { replace: true })}>
          Ulasan menu
        </button>
      </div>

      <PilihPeriode periode={periode} onUbah={ubahPeriode} />

      {tab === "menu" ? (
        <UlasanMenuManager periode={periode} />
      ) : (
        <>
          {galat && (
            <div className="pesan-error dasbor__galat" role="alert">
              <Ikon nama="peringatan" />
              <span>{galat}</span>
              <button type="button" className="tautan" onClick={() => void muat()}>
                Coba lagi
              </button>
            </div>
          )}

          <div className={"survei-dasbor" + (memuat && data ? " survei-dasbor--memuat" : "")} aria-busy={memuat}>
            <div className="ringkasan-survei">
              <AngkaKartu label="Survei masuk" nilai={r?.jumlah} sub="dalam periode ini" />
              <AngkaKartu label="Rata-rata penilaian" nilai={r ? satuDesimal(r.rata_rata_rating) : null} sub="dari 5 bintang" />
              {aspekKartu.map(([label, nilai]) => (
                <AngkaKartu
                  key={label}
                  label={label}
                  nilai={r ? satuDesimal(nilai) : null}
                  sub={nilai !== null && nilai !== undefined && nilai < ASPEK_BURUK ? "perlu perhatian" : "rata-rata aspek"}
                  perhatian={nilai !== null && nilai !== undefined && nilai < ASPEK_BURUK}
                />
              ))}
            </div>

            {data === null ? (
              <span className="kerangka-muat" style={{ height: 240, borderRadius: 20 }} />
            ) : r.jumlah === 0 ? (
              <Kosong judul="Belum ada survei pada periode ini">Survei muncul di sini setelah pelanggan membayar dan mengisi penilaian</Kosong>
            ) : (
              <div className="grafik-survei-grid">
                <KartuDistribusi ringkasan={r} />
                <KartuSentimen ringkasan={r} />
                <KartuKategori ringkasan={r} />
              </div>
            )}

            {data && r.jumlah > 0 && (
              <section className="daftar-survei-bagian" aria-labelledby="judul-daftar-survei">
                <div className="bagian__kepala">
                  <h2 id="judul-daftar-survei">
                    Semua survei <span className="bagian__hitung">{data.meta.total}</span>
                  </h2>
                  <p className="teks-redup">Terbaru di atas, tanpa nama dan nomor HP</p>
                </div>

                <div className="saring-survei" role="group" aria-label="Saring daftar survei">
                  <div className="isian-kecil">
                    <label htmlFor={idRating}>Bintang</label>
                    <select id={idRating} value={saring.rating} onChange={(e) => ubahSaring("rating", e.target.value)}>
                      <option value="">Semua</option>
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>
                          {n} bintang
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="isian-kecil">
                    <label htmlFor={idSentimen}>Sentimen</label>
                    <select id={idSentimen} value={saring.sentimen} onChange={(e) => ubahSaring("sentimen", e.target.value)}>
                      <option value="">Semua</option>
                      {Object.entries(LABEL_SENTIMEN).map(([kunci, label]) => (
                        <option key={kunci} value={kunci}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="isian-kecil">
                    <label htmlFor={idKategori}>Topik</label>
                    <select id={idKategori} value={saring.kategori} onChange={(e) => ubahSaring("kategori", e.target.value)}>
                      <option value="">Semua</option>
                      {Object.entries(LABEL_KATEGORI).map(([kunci, label]) => (
                        <option key={kunci} value={kunci}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {adaSaring && (
                    <button
                      type="button"
                      className="tautan"
                      onClick={() => {
                        setSaring({ rating: "", sentimen: "", kategori: "" });
                        setJumlahDimuat(PER_MUAT);
                      }}
                    >
                      Hapus saringan
                    </button>
                  )}
                </div>

                {data.items.length === 0 ? (
                  <Kosong judul="Tidak ada survei yang cocok dengan saringan" />
                ) : (
                  <ul className="daftar-survei">
                    {data.items.map((s) => (
                      <ItemSurvei key={s.id} s={s} />
                    ))}
                  </ul>
                )}

                {data.items.length < data.meta.total &&
                  (data.items.length < MAKS_DIMUAT ? (
                    <button type="button" className="tombol tombol--garis daftar-survei__lagi" onClick={() => setJumlahDimuat((n) => n + PER_MUAT)} disabled={memuat}>
                      {memuat && <span className="spinner" aria-hidden="true" />}
                      Muat lebih banyak
                    </button>
                  ) : (
                    <p className="teks-redup daftar-survei__lagi">
                      Menampilkan {MAKS_DIMUAT} survei terbaru. Persempit periode atau saringan untuk melihat yang lain.
                    </p>
                  ))}
              </section>
            )}
          </div>
        </>
      )}
    </KerangkaStaf>
  );
}
