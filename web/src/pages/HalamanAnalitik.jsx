import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Kosong } from "../components/DasborStaf";
import Dialog from "../components/Dialog";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import { formatTanggal, formatWaktuWib } from "../lib/tanggal";
import "./HalamanAntrean.css";
import "./HalamanAnalitik.css";

// Analitik (manager): upload catatan penjualan lama dari Excel (CSV) untuk analisis tim data.
// POST /analytics/upload (multipart, field "berkas"), GET /analytics/uploads (riwayat),
// GET /analytics/uploads/:id (rincian per tanggal). Aturan isi berkas: docs/kontrak-api.md bagian K.
// Tidak ada hapus: salah upload diperbaiki dengan upload ulang tanggal yang sama (datanya diganti).

const MAKS_BYTE = 5 * 1024 * 1024;
const BATAS_WAKTU_UPLOAD_MS = 120_000; // berkas besar (sampai 50.000 baris) butuh lebih dari batas bawaan 15 detik
const CONTOH_CSV =
  "tanggal,nama_menu,nama_varian,jumlah,harga_satuan\n" +
  "2026-01-03,Nasi,Reguler,12,5000\n" +
  "2026-01-03,Bakakak Ayam Kampung,Sedang,7,120000\n" +
  "2026-01-03,Lemon Tea,Es,9,15000\n";
const KOLOM_CSV = [
  ["tanggal", "YYYY-MM-DD, paling lama 24 bulan ke belakang"],
  ["nama_menu", "Sama dengan nama di menu (besar-kecil huruf diabaikan)"],
  ["nama_varian", "Sedang/Besar/Es/Panas; boleh kosong untuk menu satu ukuran"],
  ["jumlah", "Porsi terjual hari itu, 1–10.000"],
  ["harga_satuan", "Rupiah tanpa titik, mis. 120000"],
];

const angka = (n) => n.toLocaleString("id-ID");
const formatByte = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toLocaleString("id-ID", { maximumFractionDigits: 1 })} MB`);

/** Daftar tanggal ringkas: sedikit -> disebut satu per satu, banyak -> rentang + jumlah */
function ringkasTanggal(daftar) {
  const urut = [...daftar].sort();
  if (urut.length <= 5) return urut.map((t) => formatTanggal(t, { tahun: false })).join(", ");
  return `${formatTanggal(urut[0], { tahun: false })} – ${formatTanggal(urut.at(-1))} (${urut.length} tanggal)`;
}

function periksaBerkas(berkas) {
  if (!berkas) return "Pilih berkas CSV dulu";
  if (!/\.csv$/i.test(berkas.name)) return "Berkas harus berformat .csv. Dari Excel: Save As → CSV UTF-8";
  if (berkas.size === 0) return "Berkas kosong";
  if (berkas.size > MAKS_BYTE) return "Berkas melebihi 5 MB. Pecah per bulan lalu upload satu per satu";
  return null;
}

export default function HalamanAnalitik() {
  const { tampilkan } = useToast();
  const [riwayat, setRiwayat] = useState(null); // { items, meta }
  const [galatRiwayat, setGalatRiwayat] = useState("");
  const [memuatLagi, setMemuatLagi] = useState(false);
  const [hasil, setHasil] = useState(null); // jawaban upload terakhir
  const [rincian, setRincian] = useState(null); // item riwayat yang dibuka

  const muatRiwayat = useCallback(async (halaman = 1) => {
    try {
      const { data } = await api.get("/analytics/uploads", { params: { page: halaman, limit: 20 } });
      setRiwayat((lama) =>
        halaman === 1 || !lama ? data.data : { items: [...lama.items, ...data.data.items], meta: data.data.meta },
      );
      setGalatRiwayat("");
    } catch (error) {
      setGalatRiwayat(getErrorMessage(error));
    }
  }, []);

  useEffect(() => {
    const pertama = setTimeout(() => void muatRiwayat(1), 0);
    return () => clearTimeout(pertama);
  }, [muatRiwayat]);

  async function muatBerikutnya() {
    setMemuatLagi(true);
    await muatRiwayat(riwayat.meta.page + 1);
    setMemuatLagi(false);
  }

  return (
    <KerangkaStaf judul="Analitik" keterangan={<span>Upload catatan penjualan lama dari Excel untuk analisis tim data</span>}>
      <div className="analitik">
        <div className="analitik__kiri">
          <KartuUnggah
            onBerhasil={(data) => {
              setHasil(data);
              tampilkan(`${angka(data.baris_diterima)} baris dari ${data.berkas} tersimpan`);
              void muatRiwayat(1);
            }}
          />
          {hasil && <HasilUnggah hasil={hasil} onTutup={() => setHasil(null)} />}
        </div>

        <section className="analitik__kanan" aria-labelledby="judul-riwayat">
          <div className="bagian__kepala">
            <h2 id="judul-riwayat">
              Riwayat upload <span className="bagian__hitung">{riwayat?.meta.total ?? ""}</span>
            </h2>
            <p className="teks-redup">Terbaru di atas</p>
          </div>

          {galatRiwayat && (
            <div className="pesan-error dasbor__galat" role="alert">
              <Ikon nama="peringatan" />
              <span>{galatRiwayat}</span>
              <button type="button" className="tautan" onClick={() => void muatRiwayat(1)}>
                Coba lagi
              </button>
            </div>
          )}

          {riwayat === null ? (
            galatRiwayat ? null : <span className="kerangka-muat" style={{ display: "block", height: 160, borderRadius: 20 }} />
          ) : riwayat.items.length === 0 ? (
            <Kosong judul="Belum ada data penjualan yang di-upload">Berkas yang di-upload tampil di sini beserta rinciannya</Kosong>
          ) : (
            <>
              <ul className="daftar">
                {riwayat.items.map((u) => (
                  <BarisRiwayat key={u.id} upload={u} onRincian={() => setRincian(u)} />
                ))}
              </ul>
              {riwayat.items.length < riwayat.meta.total && (
                <button type="button" className="tombol tombol--garis tombol--penuh analitik__lagi" onClick={() => void muatBerikutnya()} disabled={memuatLagi}>
                  {memuatLagi && <span className="spinner" aria-hidden="true" />}
                  Muat {Math.min(20, riwayat.meta.total - riwayat.items.length)} lagi
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {rincian && <DialogRincian upload={rincian} onTutup={() => setRincian(null)} />}
    </KerangkaStaf>
  );
}

/** Pilih atau seret berkas CSV, lalu upload dengan tanda kemajuan */
function KartuUnggah({ onBerhasil }) {
  const idInput = useId();
  const refInput = useRef(null);
  const [berkas, setBerkas] = useState(null);
  const [seret, setSeret] = useState(false);
  const [kemajuan, setKemajuan] = useState(null); // 0-100 selama upload
  const [gagal, setGagal] = useState(null); // { pesan, rincian: [] }

  function pilih(daftar) {
    const b = daftar?.[0] ?? null;
    const salah = b ? periksaBerkas(b) : null;
    setBerkas(b);
    setGagal(salah ? { pesan: salah, rincian: [] } : null);
  }

  async function unggah() {
    const salah = periksaBerkas(berkas);
    if (salah) {
      setGagal({ pesan: salah, rincian: [] });
      return;
    }
    const isi = new FormData();
    isi.append("berkas", berkas);
    setGagal(null);
    setKemajuan(0);
    try {
      const { data } = await api.post("/analytics/upload", isi, {
        timeout: BATAS_WAKTU_UPLOAD_MS,
        onUploadProgress: (e) => e.total && setKemajuan(Math.min(99, Math.round((e.loaded / e.total) * 100))),
      });
      setBerkas(null);
      if (refInput.current) refInput.current.value = "";
      onBerhasil(data.data);
    } catch (error) {
      const errors = error.response?.data?.errors;
      setGagal({
        pesan: getErrorMessage(error),
        rincian: Array.isArray(errors) ? errors.map((e) => `${e.field[0].toUpperCase()}${e.field.slice(1)}: ${e.message}`) : [],
      });
    } finally {
      setKemajuan(null);
    }
  }

  const sedang = kemajuan !== null;
  return (
    <section className="kartu unggah-kartu" aria-labelledby="judul-unggah">
      <div className="unggah-kartu__kepala">
        <h2 id="judul-unggah" className="unggah-kartu__judul">
          Upload data penjualan
        </h2>
        <a className="tautan" href={`data:text/csv;charset=utf-8,${encodeURIComponent(CONTOH_CSV)}`} download="contoh-penjualan.csv">
          Unduh contoh CSV
        </a>
      </div>

      <details className="unggah-kartu__panduan">
        <summary>Isi berkas: 5 kolom, baris pertama judul kolom</summary>
        <table className="unggah-kartu__kolom">
          <tbody>
            {KOLOM_CSV.map(([kolom, isi]) => (
              <tr key={kolom}>
                <th scope="row">
                  <code>{kolom}</code>
                </th>
                <td>{isi}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="teks-redup">
          Satu baris = total satu menu + ukuran pada satu tanggal. Pemisah koma atau titik koma. Maks 5 MB dan 50.000 baris. Upload
          ulang tanggal yang sama mengganti data tanggal itu; tanggal yang punya baris salah tidak disimpan sama sekali.
        </p>
      </details>

      <label
        htmlFor={idInput}
        className={"unggah" + (seret ? " unggah--seret" : "") + (berkas ? " unggah--terisi" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setSeret(true);
        }}
        onDragLeave={() => setSeret(false)}
        onDrop={(e) => {
          e.preventDefault();
          setSeret(false);
          if (!sedang) pilih(e.dataTransfer.files);
        }}
      >
        <input
          ref={refInput}
          id={idInput}
          className="tak-terlihat"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => pilih(e.target.files)}
          disabled={sedang}
        />
        <Ikon nama="unggah" ukuran={28} />
        {berkas ? (
          <>
            <span className="unggah__nama">{berkas.name}</span>
            <span className="teks-redup angka">{formatByte(berkas.size)} · ketuk untuk ganti berkas</span>
          </>
        ) : (
          <>
            <span className="unggah__nama">Pilih berkas CSV</span>
            <span className="teks-redup">atau seret ke sini</span>
          </>
        )}
      </label>

      {sedang && (
        <div className="unggah__kemajuan" role="progressbar" aria-label="Kemajuan upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={kemajuan}>
          <span style={{ transform: `scaleX(${kemajuan / 100})` }} />
        </div>
      )}

      {gagal && (
        <div className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <div>
            <p>{gagal.pesan}</p>
            {gagal.rincian.length > 0 && (
              <ul className="unggah__rincian">
                {gagal.rincian.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        className="tombol tombol--utama tombol--besar tombol--penuh"
        onClick={() => void unggah()}
        disabled={sedang || !berkas || Boolean(periksaBerkas(berkas))}
      >
        {sedang && <span className="spinner" aria-hidden="true" />}
        {sedang ? (kemajuan >= 99 ? "Memeriksa isi berkas" : `Mengirim ${kemajuan}%`) : "Upload"}
      </button>
    </section>
  );
}

/** Ringkasan upload terakhir: berapa yang tersimpan, tanggal yang diganti/dilewati, baris salah, peringatan */
function HasilUnggah({ hasil, onTutup }) {
  const sisaSalah = hasil.kesalahan_total - hasil.kesalahan.length;
  const sisaPeringatan = hasil.peringatan_total - hasil.peringatan.length;
  return (
    <section className="kartu hasil-unggah muncul" aria-labelledby="judul-hasil" role="status">
      <div className="hasil-unggah__kepala">
        <h2 id="judul-hasil" className="unggah-kartu__judul">
          Hasil upload
        </h2>
        <button type="button" className="tombol tombol--ikon tombol--hantu" onClick={onTutup} aria-label="Tutup hasil upload">
          <Ikon nama="silang" ukuran={18} />
        </button>
      </div>
      <p className="hasil-unggah__berkas">{hasil.berkas}</p>

      <dl className="hasil-unggah__angka">
        <div>
          <dt>Tersimpan</dt>
          <dd className="angka">{angka(hasil.baris_diterima)}</dd>
        </div>
        <div className={hasil.baris_ditolak > 0 ? "hasil-unggah__angka--salah" : undefined}>
          <dt>Baris salah</dt>
          <dd className="angka">{angka(hasil.baris_ditolak)}</dd>
        </div>
        <div>
          <dt>Dilewati</dt>
          <dd className="angka">{angka(hasil.baris_dilewati)}</dd>
        </div>
      </dl>

      <ul className="hasil-unggah__tanggal">
        <li>
          <Ikon nama="centang" ukuran={16} />
          <span>Tanggal tersimpan: {ringkasTanggal(hasil.tanggal_diterima)}</span>
        </li>
        {hasil.tanggal_diganti.length > 0 && (
          <li>
            <Ikon nama="ulang" ukuran={16} />
            <span>Mengganti data upload sebelumnya: {ringkasTanggal(hasil.tanggal_diganti)}</span>
          </li>
        )}
        {hasil.tanggal_dilewati.length > 0 && (
          <li className="hasil-unggah__perhatian">
            <Ikon nama="peringatan" ukuran={16} />
            <span>
              Tidak disimpan karena ada baris salah: {ringkasTanggal(hasil.tanggal_dilewati)}. Perbaiki berkasnya lalu upload ulang tanggal itu.
            </span>
          </li>
        )}
      </ul>

      {hasil.kesalahan.length > 0 && (
        <details className="hasil-unggah__daftar" open>
          <summary>Baris salah ({angka(hasil.kesalahan_total)})</summary>
          <ul>
            {hasil.kesalahan.map((k) => (
              <li key={`${k.baris}-${k.pesan}`}>
                <span className="angka">Baris {k.baris}</span> {k.pesan}
              </li>
            ))}
          </ul>
          {sisaSalah > 0 && <p className="teks-redup">dan {angka(sisaSalah)} baris salah lainnya</p>}
        </details>
      )}

      {hasil.peringatan.length > 0 && (
        <details className="hasil-unggah__daftar">
          <summary>Peringatan ({angka(hasil.peringatan_total)})</summary>
          <ul>
            {hasil.peringatan.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          {sisaPeringatan > 0 && <p className="teks-redup">dan {angka(sisaPeringatan)} peringatan lainnya</p>}
        </details>
      )}
    </section>
  );
}

function BarisRiwayat({ upload: u, onRincian }) {
  const sebagianDiganti = u.jumlah_baris < u.baris_diterima;
  return (
    <li className="baris riwayat-unggah">
      <div className="baris__isi">
        <p className="baris__nama" title={u.berkas}>
          {u.berkas}
        </p>
        <p className="baris__meta angka">
          <span>
            {formatTanggal(u.periode_mulai, { tahun: false })} – {formatTanggal(u.periode_selesai)}
          </span>
          <span>
            {angka(u.tanggal_terisi)} tanggal · {angka(u.jumlah_baris)} baris dipakai
          </span>
          {u.baris_ditolak > 0 && <span className="tag tag--merah">{angka(u.baris_ditolak)} ditolak</span>}
          {sebagianDiganti && (
            <span className="tag tag--redup">{u.jumlah_baris === 0 ? "Sudah diganti upload lain" : "Sebagian diganti upload lain"}</span>
          )}
        </p>
        <p className="baris__meta">
          Diunggah {formatWaktuWib(u.waktu_unggah)} oleh {u.diunggah_oleh ?? "akun yang sudah dihapus"}
        </p>
      </div>
      <button type="button" className="tombol tombol--garis baris__aksi" onClick={onRincian} disabled={u.jumlah_baris === 0}>
        Rincian
      </button>
    </li>
  );
}

/** Rincian satu upload per tanggal: baris, porsi, penjualan (dengan batang pembanding) dan totalnya */
function DialogRincian({ upload, onTutup }) {
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");

  useEffect(() => {
    let batal = false;
    api
      .get(`/analytics/uploads/${upload.id}`, { params: { limit: 366 } })
      .then(({ data: res }) => !batal && setData(res.data))
      .catch((error) => !batal && setGalat(getErrorMessage(error)));
    return () => {
      batal = true;
    };
  }, [upload.id]);

  const tanggal = data?.tanggal ?? [];
  const tertinggi = Math.max(1, ...tanggal.map((t) => t.total_penjualan));
  const total = tanggal.reduce(
    (s, t) => ({ baris: s.baris + t.jumlah_baris, porsi: s.porsi + t.total_porsi, penjualan: s.penjualan + t.total_penjualan }),
    { baris: 0, porsi: 0, penjualan: 0 },
  );

  return (
    <Dialog judul="Rincian per tanggal" keterangan={upload.berkas} onTutup={onTutup} lebar="720px">
      {galat ? (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      ) : data === null ? (
        <span className="kerangka-muat" style={{ display: "block", height: 220, borderRadius: 16 }} aria-label="Memuat rincian" />
      ) : (
        <div className="rincian-tanggal__bungkus">
          <table className="rincian-tanggal">
            <caption className="tak-terlihat">Penjualan per tanggal dari {upload.berkas}</caption>
            <thead>
              <tr>
                <th scope="col">Tanggal</th>
                <th scope="col" className="rincian-tanggal__angka">
                  Baris
                </th>
                <th scope="col" className="rincian-tanggal__angka">
                  Porsi
                </th>
                <th scope="col" className="rincian-tanggal__penjualan">
                  Penjualan
                </th>
              </tr>
            </thead>
            <tbody>
              {tanggal.map((t) => (
                <tr key={t.tanggal}>
                  <th scope="row" className="angka">
                    {formatTanggal(t.tanggal)}
                  </th>
                  <td className="rincian-tanggal__angka angka">{angka(t.jumlah_baris)}</td>
                  <td className="rincian-tanggal__angka angka">{angka(t.total_porsi)}</td>
                  <td className="rincian-tanggal__penjualan">
                    <span className="rincian-tanggal__nilai angka">{formatRupiah(t.total_penjualan)}</span>
                    <span className="rincian-tanggal__batang" aria-hidden="true">
                      <span style={{ transform: `scaleX(${t.total_penjualan / tertinggi})` }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="rincian-tanggal__angka angka">{angka(total.baris)}</td>
                <td className="rincian-tanggal__angka angka">{angka(total.porsi)}</td>
                <td className="rincian-tanggal__penjualan angka">{formatRupiah(total.penjualan)}</td>
              </tr>
            </tfoot>
          </table>
          {data.meta.total > tanggal.length && (
            <p className="teks-redup">
              Menampilkan {angka(tanggal.length)} dari {angka(data.meta.total)} tanggal
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
