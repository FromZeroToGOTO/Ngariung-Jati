import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AngkaKartu, Kosong } from "./DasborStaf";
import Ikon from "./Ikon";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import { formatWaktuWib } from "../lib/tanggal";
import "./UlasanMenuManager.css";

// Tab "Ulasan menu" di halaman Survei (/manager/survei?tab=menu): GET /menu-reviews dan
// PATCH /menu-reviews/:id/hidden (kontrak kelompok I). Ringkasan dihitung dari seluruh periode dan tanpa ulasan yang
// disembunyikan; filter menu/bintang/sentimen/tampilan hanya menyaring daftar. Kelas grafik dan chip memakai gaya
// halaman Survei (HalamanSurvei.css) supaya kedua tab seragam.

const LABEL_SENTIMEN = {
  positif: "Positif",
  campuran: "Campuran",
  negatif: "Negatif",
  belum_dianalisis: "Belum dianalisis",
  tanpa_ulasan: "Bintang saja",
};
const LABEL_TAMPIL = { semua: "Semua", terlihat: "Terlihat pelanggan", disembunyikan: "Disembunyikan" };
const URUTAN_SENTIMEN = ["positif", "campuran", "negatif"];
const SARING_KOSONG = { menu_item_id: "", rating: "", sentimen: "", tampil: "semua" };
const PER_MUAT = 20;
const MAKS_DIMUAT = 100;

const satuDesimal = (n) => (n === null || n === undefined ? "–" : n.toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const persen = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Sentimen teks ulasan: bilah tersegmen + legenda, sama dengan kartu sentimen survei */
function KartuSentimenUlasan({ sentimen }) {
  const dianalisis = URUTAN_SENTIMEN.reduce((s, k) => s + sentimen[k], 0);
  const keterangan = URUTAN_SENTIMEN.map((k) => `${LABEL_SENTIMEN[k]} ${sentimen[k]} (${persen(sentimen[k], dianalisis)}%)`).join(", ");
  return (
    <section className="kartu grafik-survei" aria-labelledby="judul-sentimen-ulasan">
      <h2 id="judul-sentimen-ulasan" className="grafik-survei__judul">
        Sentimen ulasan
      </h2>
      {dianalisis === 0 ? (
        <p className="teks-redup">Belum ada ulasan yang selesai dianalisis.</p>
      ) : (
        <>
          <div className="bilah-sentimen" role="img" aria-label={`Sentimen ${dianalisis} ulasan: ${keterangan}`}>
            {URUTAN_SENTIMEN.filter((k) => sentimen[k] > 0).map((k) => (
              <span
                key={k}
                className={`bilah-sentimen__bagian sentimen--${k}`}
                style={{ flexGrow: sentimen[k] }}
                title={`${LABEL_SENTIMEN[k]}: ${sentimen[k]} ulasan (${persen(sentimen[k], dianalisis)}%)`}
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
        Dari {dianalisis} ulasan berteks yang dianalisis AI. Belum dianalisis {sentimen.belum_dianalisis} · bintang saja{" "}
        {sentimen.tanpa_ulasan}.
      </p>
    </section>
  );
}

/** Tabel per menu; klik nama menu = saring daftar ke menu itu (klik lagi = semua menu) */
function TabelPerMenu({ perMenu, terpilih, onPilih }) {
  return (
    <section className="kartu grafik-survei ulasan-per-menu" aria-labelledby="judul-per-menu">
      <h2 id="judul-per-menu" className="grafik-survei__judul">
        Per menu
      </h2>
      <div className="ulasan-per-menu__bungkus">
        <table className="ulasan-per-menu__tabel">
          <thead>
            <tr>
              <th scope="col">Menu</th>
              <th scope="col" className="ulasan-per-menu__angka">
                Ulasan
              </th>
              <th scope="col" className="ulasan-per-menu__angka">
                Bintang
              </th>
              {URUTAN_SENTIMEN.map((k) => (
                <th key={k} scope="col" className="ulasan-per-menu__angka">
                  <span className={`titik-sentimen sentimen--${k}`} aria-hidden="true" /> {LABEL_SENTIMEN[k]}
                </th>
              ))}
              <th scope="col" className="ulasan-per-menu__angka">
                Disembunyikan
              </th>
            </tr>
          </thead>
          <tbody>
            {perMenu.map((m) => {
              const dipilih = String(m.menu_item_id) === terpilih;
              return (
                <tr key={m.menu_item_id} className={dipilih ? "ulasan-per-menu__dipilih" : undefined}>
                  <th scope="row">
                    <button
                      type="button"
                      className="tautan ulasan-per-menu__nama"
                      aria-pressed={dipilih}
                      onClick={() => onPilih(dipilih ? "" : String(m.menu_item_id))}
                    >
                      {m.nama}
                    </button>
                  </th>
                  <td className="ulasan-per-menu__angka angka">{m.jumlah}</td>
                  <td className="ulasan-per-menu__angka angka">
                    {m.rata_rata === null ? (
                      "–"
                    ) : (
                      <span className="ulasan-per-menu__bintang">
                        {satuDesimal(m.rata_rata)} <Ikon nama="bintang" ukuran={13} label="bintang" />
                      </span>
                    )}
                  </td>
                  {URUTAN_SENTIMEN.map((k) => (
                    <td key={k} className={"ulasan-per-menu__angka angka" + (m[k] === 0 ? " teks-redup" : "")}>
                      {m[k]}
                    </td>
                  ))}
                  <td className={"ulasan-per-menu__angka angka" + (m.disembunyikan === 0 ? " teks-redup" : "")}>{m.disembunyikan}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="grafik-survei__catatan teks-redup">
        Pilih nama menu untuk melihat ulasannya saja. Angka tanpa ulasan yang disembunyikan.
      </p>
    </section>
  );
}

function ItemUlasan({ u, sibuk, onUbahTampil }) {
  return (
    <li className={"kartu item-survei item-ulasan" + (u.disembunyikan ? " item-ulasan--sembunyi" : "")}>
      <div className="item-survei__kepala">
        <span className="item-ulasan__menu">
          <strong>{u.nama_menu}</strong>
          <span className="item-survei__bintang" role="img" aria-label={`${u.rating} dari 5 bintang`}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Ikon key={n} nama="bintang" ukuran={16} className={n <= u.rating ? "item-survei__bintang-isi" : undefined} />
            ))}
          </span>
        </span>
        <span className="teks-redup angka">
          {u.meja.length > 0 && <>Meja {u.meja.join(" + ")} · </>}
          {formatWaktuWib(u.waktu)}
        </span>
      </div>
      {u.ulasan ? <p className="item-survei__komentar">{u.ulasan}</p> : <p className="teks-redup">Bintang saja, tanpa teks</p>}
      <div className="item-ulasan__bawah">
        <div className="item-survei__label">
          {u.sentimen && (
            <span className="chip-survei">
              <span className={`titik-sentimen sentimen--${u.sentimen}`} aria-hidden="true" />
              {LABEL_SENTIMEN[u.sentimen]}
            </span>
          )}
          {u.status_analisis === "menunggu" && <span className="chip-survei">Menunggu analisis AI</span>}
          {u.status_analisis === "gagal" && <span className="chip-survei">Analisis AI gagal</span>}
          {u.disembunyikan && <span className="chip-survei chip-survei--topik">Disembunyikan dari pelanggan</span>}
        </div>
        <button type="button" className="tombol tombol--garis item-ulasan__tombol" disabled={sibuk} onClick={() => onUbahTampil(u)}>
          {sibuk && <span className="spinner" aria-hidden="true" />}
          {u.disembunyikan ? "Tampilkan lagi" : "Sembunyikan"}
        </button>
      </div>
    </li>
  );
}

export default function UlasanMenuManager({ periode }) {
  const { tampilkan } = useToast();
  const [saring, setSaring] = useState(SARING_KOSONG);
  const [jumlahDimuat, setJumlahDimuat] = useState(PER_MUAT);
  const [data, setData] = useState(null);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState("");
  const [sibukId, setSibukId] = useState(null);
  const urutan = useRef(0);
  const idMenu = useId();
  const idRating = useId();
  const idSentimen = useId();
  const idTampil = useId();

  const muat = useCallback(async () => {
    const ke = ++urutan.current;
    setMemuat(true);
    try {
      const params = { dari: periode.dari, sampai: periode.sampai, limit: Math.min(MAKS_DIMUAT, jumlahDimuat) };
      for (const [kunci, nilai] of Object.entries(saring)) if (nilai && nilai !== "semua") params[kunci] = nilai;
      const { data: jawaban } = await api.get("/menu-reviews", { params });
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

  // Dijadwalkan lewat setTimeout supaya setState tidak terjadi langsung di dalam effect
  useEffect(() => {
    const jeda = setTimeout(() => void muat(), 0);
    return () => clearTimeout(jeda);
  }, [muat]);

  function ubahSaring(kunci, nilai) {
    setSaring((lama) => ({ ...lama, [kunci]: nilai }));
    setJumlahDimuat(PER_MUAT);
  }

  async function ubahTampil(u) {
    setSibukId(u.id);
    try {
      await api.patch(`/menu-reviews/${u.id}/hidden`, { disembunyikan: !u.disembunyikan });
      tampilkan(u.disembunyikan ? "Ulasan ditampilkan lagi ke pelanggan" : "Ulasan disembunyikan dari pelanggan", "sukses");
      await muat();
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      setSibukId(null);
    }
  }

  const r = data?.ringkasan;
  const adaSaring = Object.entries(saring).some(([k, v]) => v !== SARING_KOSONG[k]);
  const adaData = r && (r.jumlah > 0 || r.disembunyikan > 0);

  return (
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
          <AngkaKartu label="Ulasan menu masuk" nilai={r?.jumlah} sub="dalam periode ini" />
          <AngkaKartu label="Rata-rata bintang" nilai={r ? satuDesimal(r.rata_rata) : null} sub="dari 5 bintang" />
          <AngkaKartu
            label="Ulasan negatif"
            nilai={r?.sentimen.negatif}
            sub={r?.sentimen.negatif > 0 ? "perlu dicek" : "hasil analisis AI"}
            perhatian={r?.sentimen.negatif > 0}
          />
          <AngkaKartu label="Disembunyikan" nilai={r?.disembunyikan} sub="tidak tampil ke pelanggan" />
        </div>

        {data === null ? (
          <span className="kerangka-muat" style={{ height: 240, borderRadius: 20 }} />
        ) : !adaData ? (
          <Kosong judul="Belum ada ulasan menu pada periode ini">
            Ulasan muncul di sini setelah pelanggan membayar dan menilai menu yang dipesan
          </Kosong>
        ) : (
          <div className="ulasan-menu-grid">
            <KartuSentimenUlasan sentimen={r.sentimen} />
            <TabelPerMenu perMenu={r.per_menu} terpilih={saring.menu_item_id} onPilih={(id) => ubahSaring("menu_item_id", id)} />
          </div>
        )}

        {adaData && (
          <section className="daftar-survei-bagian" aria-labelledby="judul-daftar-ulasan">
            <div className="bagian__kepala">
              <h2 id="judul-daftar-ulasan">
                Semua ulasan menu <span className="bagian__hitung">{data.meta.total}</span>
              </h2>
              <p className="teks-redup">Terbaru di atas. Sembunyikan ulasan yang tidak pantas; bisa ditampilkan lagi</p>
            </div>

            <div className="saring-survei" role="group" aria-label="Saring daftar ulasan menu">
              <div className="isian-kecil">
                <label htmlFor={idMenu}>Menu</label>
                <select id={idMenu} value={saring.menu_item_id} onChange={(e) => ubahSaring("menu_item_id", e.target.value)}>
                  <option value="">Semua menu</option>
                  {r.per_menu.map((m) => (
                    <option key={m.menu_item_id} value={m.menu_item_id}>
                      {m.nama}
                    </option>
                  ))}
                </select>
              </div>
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
                <label htmlFor={idTampil}>Tampilan</label>
                <select id={idTampil} value={saring.tampil} onChange={(e) => ubahSaring("tampil", e.target.value)}>
                  {Object.entries(LABEL_TAMPIL).map(([kunci, label]) => (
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
                    setSaring(SARING_KOSONG);
                    setJumlahDimuat(PER_MUAT);
                  }}
                >
                  Hapus saringan
                </button>
              )}
            </div>

            {data.items.length === 0 ? (
              <Kosong judul="Tidak ada ulasan yang cocok dengan saringan" />
            ) : (
              <ul className="daftar-survei">
                {data.items.map((u) => (
                  <ItemUlasan key={u.id} u={u} sibuk={sibukId === u.id} onUbahTampil={(x) => void ubahTampil(x)} />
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
                  Menampilkan {MAKS_DIMUAT} ulasan terbaru. Persempit periode atau saringan untuk melihat yang lain.
                </p>
              ))}
          </section>
        )}
      </div>
    </>
  );
}
