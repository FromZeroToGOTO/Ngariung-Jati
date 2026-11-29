import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AngkaKartu, Kosong } from "../components/DasborStaf";
import GrafikJam from "../components/GrafikJam";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { TandaSimulasi } from "../components/Tagihan";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import { formatTanggal, hariIniWib, mundurHari } from "../lib/tanggal";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanDasborManager.css";

// Dashboard manager (/manager): GET /dashboard/manager (rumus: docs/metrik-dashboard.md), GET /dashboard/forecast
// (besok), POST /dashboard/simulate, GET /surveys/summary (7 hari sampai tanggal terpilih).
// Angka hari ini diambil ulang setiap ada kabar real-time yang memengaruhinya, ditambah tiap menit sebagai cadangan
// (dan untuk angka yang berubah karena waktu, mis. pesanan terlambat). Fitur AI tidak pernah membuat halaman gagal:
// cadangan ditandai.

// Kabar yang bisa mengubah angka hari ini: kunjungan, antrean, dapur, okupansi meja, pendapatan, menu terlaris, survei
const EVENT_DASBOR = [
  "antrean:berubah",
  "kunjungan:baru",
  "kunjungan:selesai",
  "meja:berubah",
  "pesanan:baru",
  "pesanan:status",
  "pesanan:item_batal",
  "tagihan:berubah",
  "survei:baru",
];

const SERI_PER_JAM = [
  { kunci: "grup_datang", label: "Grup datang", bentuk: "kolom", kelas: "seri-1" },
  { kunci: "antrean", label: "Antrean di awal jam", bentuk: "garis", kelas: "seri-2" },
];
const SERI_PREDIKSI = [{ kunci: "prediksi_grup", label: "Perkiraan grup", bentuk: "kolom", kelas: "seri-1", rentang: (b) => b.rentang }];

const kosongStrip = (n, akhiran = "") => (n === null || n === undefined ? "–" : `${n.toLocaleString("id-ID")}${akhiran}`);
const satuDesimal = (n) => (n === null || n === undefined ? "–" : n.toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const persen = (n) => (n === null || n === undefined ? "–" : `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`);

function PilihTanggal({ tanggal, onUbah }) {
  const id = useId();
  const hariIni = hariIniWib();
  const kemarin = mundurHari(hariIni, 1);
  return (
    <div className="pilih-tanggal" role="group" aria-label="Tanggal dashboard">
      <div className="pilih-tanggal__preset">
        <button type="button" aria-pressed={tanggal === hariIni} onClick={() => onUbah(hariIni)}>
          Hari ini
        </button>
        <button type="button" aria-pressed={tanggal === kemarin} onClick={() => onUbah(kemarin)}>
          Kemarin
        </button>
      </div>
      <label className="tak-terlihat" htmlFor={id}>
        Pilih tanggal
      </label>
      <input id={id} type="date" value={tanggal} max={hariIni} onChange={(e) => e.target.value && onUbah(e.target.value)} />
    </div>
  );
}

/** Menu terlaris: daftar meter satu warna, panjang relatif terhadap menu teratas */
function KartuMenuTerlaris({ menu }) {
  const teratas = menu[0]?.jumlah ?? 0;
  return (
    <section className="kartu kartu-dasbor" aria-labelledby="judul-terlaris">
      <h2 id="judul-terlaris" className="kartu-dasbor__judul">
        Menu terlaris
      </h2>
      {menu.length === 0 ? (
        <p className="teks-redup">Belum ada pesanan pada tanggal ini.</p>
      ) : (
        <ol className="terlaris">
          {menu.map((m, i) => (
            <li key={m.nama} className="terlaris__baris">
              <span className="terlaris__urut angka">{i + 1}</span>
              <span className="terlaris__isi">
                <span className="terlaris__nama">{m.nama}</span>
                <span className="terlaris__jalur" aria-hidden="true">
                  <span style={{ width: `${teratas ? (m.jumlah / teratas) * 100 : 0}%` }} />
                </span>
              </span>
              <span className="terlaris__jumlah angka">{m.jumlah} porsi</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function KartuPrediksi({ prediksi }) {
  return (
    <section className="kartu kartu-dasbor" aria-labelledby="judul-prediksi">
      <div className="kartu-dasbor__kepala">
        <h2 id="judul-prediksi" className="kartu-dasbor__judul">
          Perkiraan kedatangan besok
        </h2>
        {prediksi?.tersedia && <span className="tag">{prediksi.sumber === "ai" ? "Model AI" : "Rata-rata 4 minggu"}</span>}
      </div>
      {prediksi === null ? (
        <span className="kerangka-muat" style={{ height: 220 }} />
      ) : prediksi.galat ? (
        <p className="pesan-error">
          <Ikon nama="peringatan" />
          <span>{prediksi.galat}</span>
        </p>
      ) : !prediksi.tersedia ? (
        <Kosong judul={prediksi.pesan}>Prediksi muncul setelah ada data kunjungan beberapa minggu</Kosong>
      ) : (
        <>
          <p className="teks-redup angka">
            {formatTanggal(prediksi.tanggal)} · sekitar <strong className="kartu-dasbor__tebal">{prediksi.total_prediksi_orang} orang</strong>.
            Garis tipis = rentang perkiraan.
          </p>
          <GrafikJam baris={prediksi.per_jam} seri={SERI_PREDIKSI} label="Perkiraan grup datang per jam besok" />
        </>
      )}
    </section>
  );
}

function KartuSimulasi({ tanggal }) {
  const [tambahMeja, setTambahMeja] = useState("2");
  const [kenaikan, setKenaikan] = useState("0");
  const [hasil, setHasil] = useState(null);
  const [sedang, setSedang] = useState(false);
  const [galat, setGalat] = useState("");
  const idMeja = useId();
  const idKenaikan = useId();

  async function hitung(e) {
    e.preventDefault();
    setSedang(true);
    setGalat("");
    try {
      const { data } = await api.post("/dashboard/simulate", {
        tanggal,
        tambah_meja: Number(tambahMeja) || 0,
        kenaikan_pengunjung_persen: Number(kenaikan) || 0,
      });
      setHasil(data.data);
    } catch (error) {
      const rincian = error.response?.data?.errors?.[0]?.message;
      setGalat(rincian ?? getErrorMessage(error));
    } finally {
      setSedang(false);
    }
  }

  const baris = hasil?.tersedia
    ? [
        ["Rata-rata tunggu", hasil.sebelum.rata_rata_tunggu_menit, hasil.sesudah.rata_rata_tunggu_menit, "mnt"],
        ["Antrean terpanjang", hasil.sebelum.antrean_terpanjang, hasil.sesudah.antrean_terpanjang, "grup"],
      ]
    : [];

  return (
    <section className="kartu kartu-dasbor" aria-labelledby="judul-simulasi">
      <h2 id="judul-simulasi" className="kartu-dasbor__judul">
        Bagaimana jika…
      </h2>
      <form className="simulasi" onSubmit={hitung}>
        <div className="isian-dasbor">
          <label htmlFor={idMeja}>Tambah meja</label>
          <input id={idMeja} type="number" inputMode="numeric" min={-27} max={50} step={1} value={tambahMeja} onChange={(e) => setTambahMeja(e.target.value)} />
        </div>
        <div className="isian-dasbor">
          <label htmlFor={idKenaikan}>Kenaikan pengunjung (%)</label>
          <input id={idKenaikan} type="number" inputMode="numeric" min={-90} max={300} step={5} value={kenaikan} onChange={(e) => setKenaikan(e.target.value)} />
        </div>
        <button type="submit" className="tombol tombol--utama" disabled={sedang}>
          {sedang && <span className="spinner" aria-hidden="true" />}
          Hitung
        </button>
      </form>
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}
      {hasil && !hasil.tersedia && <p className="teks-redup">{hasil.pesan}</p>}
      {hasil?.tersedia && (
        <div className="hasil-simulasi" aria-live="polite">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span className="tak-terlihat">Ukuran</span>
                </th>
                <th scope="col">Sekarang</th>
                <th scope="col">Skenario</th>
              </tr>
            </thead>
            <tbody>
              {baris.map(([nama, sebelum, sesudah, satuan]) => (
                <tr key={nama}>
                  <th scope="row">{nama}</th>
                  <td className="angka">
                    {sebelum} {satuan}
                  </td>
                  <td className="angka">
                    {sesudah} {satuan}
                    <span className="teks-redup">
                      {" "}
                      ({sesudah - sebelum > 0 ? "+" : ""}
                      {sesudah - sebelum})
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>{hasil.kesimpulan}</p>
          <p className="teks-redup hasil-simulasi__dasar angka">
            Dasar: {hasil.kondisi_sekarang.jumlah_meja} meja, rata-rata duduk {hasil.kondisi_sekarang.rata_rata_lama_duduk_menit} menit,{" "}
            {hasil.kondisi_sekarang.rata_rata_orang_per_grup.toLocaleString("id-ID")} orang per grup.
          </p>
        </div>
      )}
    </section>
  );
}

function KartuRingkasanSurvei({ ringkasan }) {
  const r = ringkasan?.data;
  return (
    <section className="kartu kartu-dasbor" aria-labelledby="judul-ringkasan">
      <div className="kartu-dasbor__kepala">
        <h2 id="judul-ringkasan" className="kartu-dasbor__judul">
          Kata pelanggan, 7 hari terakhir
        </h2>
        {r && r.statistik.jumlah > 0 && <span className="tag">{r.sumber === "ai" ? "Ringkasan AI" : "Tanpa AI"}</span>}
      </div>
      {!ringkasan ? (
        <span className="kerangka-muat" style={{ height: 160 }} />
      ) : ringkasan.galat ? (
        <p className="pesan-error">
          <Ikon nama="peringatan" />
          <span>{ringkasan.galat}</span>
        </p>
      ) : r.statistik.jumlah === 0 ? (
        <p className="teks-redup">Belum ada survei pada periode ini.</p>
      ) : (
        <>
          <p className="teks-redup angka">
            {r.statistik.jumlah} survei · rata-rata {satuDesimal(r.statistik.rata_rata_rating)} dari 5 bintang
          </p>
          {r.sumber === "ai" ? (
            <>
              <p className="ringkasan-survei-ai">{r.ringkasan}</p>
              {r.poin_positif.length > 0 && (
                <div>
                  <h3 className="kartu-dasbor__subjudul">Yang dipuji</h3>
                  <ul className="poin-survei">
                    {r.poin_positif.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
              {r.poin_perbaikan.length > 0 && (
                <div>
                  <h3 className="kartu-dasbor__subjudul">Yang perlu diperbaiki</h3>
                  <ul className="poin-survei">
                    {r.poin_perbaikan.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="teks-redup">Ringkasan AI sedang tidak tersedia. Komentar dengan bintang terendah:</p>
              <ul className="poin-survei">
                {r.komentar_terendah.map((k) => (
                  <li key={`${k.waktu}-${k.komentar}`}>
                    <span className="angka">{k.rating}★</span> {k.komentar}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <Link className="tautan" to="/manager/survei">
        Lihat semua survei
        <Ikon nama="kanan" ukuran={16} />
      </Link>
    </section>
  );
}

export default function HalamanDasborManager() {
  const [tanggal, setTanggal] = useState(hariIniWib);
  const [dasbor, setDasbor] = useState(null);
  const [galat, setGalat] = useState("");
  const [prediksi, setPrediksi] = useState(null);
  const [ringkasan, setRingkasan] = useState(null); // { untuk: tanggal, data } atau { untuk, galat }
  const urutan = useRef(0);

  const muat = useCallback(async () => {
    const ke = ++urutan.current;
    try {
      const { data } = await api.get("/dashboard/manager", { params: { tanggal } });
      if (ke !== urutan.current) return;
      setDasbor(data.data);
      setGalat("");
    } catch (error) {
      if (ke === urutan.current) setGalat(getErrorMessage(error));
    }
  }, [tanggal]);
  const muatSebentarLagi = useMuatOtomatis(muat, 60_000);
  // Rentetan kabar (mis. dapur menandai beberapa pesanan) cukup memicu satu kali muat ulang. Tanggal lain tidak ikut berubah
  const tersambung = useSoketStaf(
    Object.fromEntries(
      EVENT_DASBOR.map((nama) => [
        nama,
        () => {
          if (tanggal === hariIniWib()) muatSebentarLagi();
        },
      ]),
    ),
    () => void muat(),
  );

  // Prediksi besok tidak bergantung pada tanggal terpilih: cukup sekali
  useEffect(() => {
    let batal = false;
    api
      .get("/dashboard/forecast")
      .then(({ data }) => !batal && setPrediksi(data.data))
      .catch((error) => !batal && setPrediksi({ galat: getErrorMessage(error) }));
    return () => {
      batal = true;
    };
  }, []);

  useEffect(() => {
    let batal = false;
    api
      .get("/surveys/summary", { params: { dari: mundurHari(tanggal, 6), sampai: tanggal } })
      .then(({ data }) => !batal && setRingkasan({ untuk: tanggal, data: data.data }))
      .catch((error) => !batal && setRingkasan({ untuk: tanggal, galat: getErrorMessage(error) }));
    return () => {
      batal = true;
    };
  }, [tanggal]);

  const d = dasbor?.tanggal === tanggal ? dasbor : null;
  const besok = mundurHari(hariIniWib(), -1);

  return (
    <KerangkaStaf
      judul="Dashboard"
      keterangan={
        <>
          <span className="angka">{formatTanggal(tanggal)}</span>
          {tanggal === hariIniWib() && (
            <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
              {tersambung ? "Tersambung" : "Menyambungkan"}
            </span>
          )}
        </>
      }
      aksi={<PilihTanggal tanggal={tanggal} onUbah={setTanggal} />}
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

      <div className="dasbor-manager" aria-busy={!d}>
        <div className="kpi-dasbor">
          <AngkaKartu
            label="Kunjungan"
            nilai={d ? kosongStrip(d.kunjungan.grup) : null}
            sub={d ? `${kosongStrip(d.kunjungan.orang)} orang · ${satuDesimal(d.kunjungan.rata_rata_per_grup)} per grup` : ""}
          />
          <AngkaKartu
            label="Waiting list"
            nilai={d ? kosongStrip(d.antrean.total_daftar) : null}
            sub={d ? `${d.antrean.duduk} duduk · ${d.antrean.dilewati} dilewati · ${d.antrean.batal} batal` : ""}
          />
          <AngkaKartu label="Rata-rata tunggu" nilai={d ? kosongStrip(d.antrean.rata_rata_tunggu_menit, " mnt") : null} sub="dari daftar sampai duduk" />
          <AngkaKartu
            label="Pesanan dapur"
            nilai={d ? kosongStrip(d.dapur.pesanan) : null}
            sub={d ? `masak ${kosongStrip(d.dapur.rata_rata_masak_menit, " mnt")} · ${d.dapur.terlambat} terlambat` : ""}
            perhatian={Boolean(d?.dapur.terlambat)}
          />
          <AngkaKartu
            label="Meja terisi saat ini"
            nilai={d ? persen(d.meja.okupansi_sekarang_persen) : null}
            sub={d ? `${d.meja.terpakai} dari ${d.meja.total} meja` : ""}
          />
          <AngkaKartu
            label="Survei"
            nilai={d ? (d.survei.rata_rata_rating === null ? "–" : `${satuDesimal(d.survei.rata_rata_rating)}★`) : null}
            sub={d ? `${d.survei.jumlah} survei · ${d.kunjungan.grup ? Math.round((d.survei.jumlah / d.kunjungan.grup) * 100) : 0}% grup mengisi` : ""}
          />
        </div>

        <section className="kartu kartu-dasbor pendapatan-dasbor" aria-labelledby="judul-pendapatan">
          <div className="kartu-dasbor__kepala">
            <h2 id="judul-pendapatan" className="kartu-dasbor__judul">
              Pendapatan
            </h2>
            <TandaSimulasi />
          </div>
          <p className="pendapatan-dasbor__total">{d ? formatRupiah(d.pendapatan_simulasi.total) : "–"}</p>
          {d && (
            <p className="teks-redup angka">
              QRIS {formatRupiah(d.pendapatan_simulasi.qris)} · Tunai {formatRupiah(d.pendapatan_simulasi.tunai)} · hanya pembayaran yang berhasil
            </p>
          )}
        </section>

        <div className="dasbor-manager__baris">
          <section className="kartu kartu-dasbor" aria-labelledby="judul-per-jam">
            <h2 id="judul-per-jam" className="kartu-dasbor__judul">
              Kedatangan dan antrean per jam
            </h2>
            {d ? (
              <GrafikJam baris={d.per_jam} seri={SERI_PER_JAM} label="Grup datang dan antrean di awal setiap jam" />
            ) : (
              <span className="kerangka-muat" style={{ height: 250 }} />
            )}
          </section>
          {d ? <KartuMenuTerlaris menu={d.menu_terlaris} /> : <span className="kerangka-muat" style={{ height: 250, borderRadius: 20 }} />}
        </div>

        <div className="dasbor-manager__baris">
          <KartuPrediksi prediksi={prediksi} />
          <KartuSimulasi tanggal={besok} />
        </div>

        <KartuRingkasanSurvei ringkasan={ringkasan?.untuk === tanggal ? ringkasan : null} />
      </div>
    </KerangkaStaf>
  );
}
