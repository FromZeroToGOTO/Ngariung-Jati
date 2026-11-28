import { useEffect, useMemo, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import "./DialogDudukkan.css";

const MAKS_MEJA = 4; // POST /sessions: 1-4 meja, meja pertama = meja utama

const labelArea = (area) => (area ? area.charAt(0).toUpperCase() + area.slice(1) : "Lainnya");

/**
 * Jendela "Pilih meja" saat antrean hadir: GET /tables/suggest + GET /tables?status=kosong, lalu POST /sessions.
 * Meja saran langsung terpilih; penerima tamu boleh memilih meja kosong lain (saran hanya saran).
 * sebagian = true: hanya sebagian rombongan yang datang dulu (jumlah < yang didaftarkan -> hadir_sebagian).
 * onSelesai(namaMeja) dipanggil setelah berhasil, mis. "M05 + M06".
 */
export default function DialogDudukkan({ antrean, sebagian, onTutup, onSelesai }) {
  const maksOrang = sebagian ? antrean.jumlah_orang - 1 : 30;
  const [jumlah, setJumlah] = useState(sebagian ? Math.max(1, antrean.jumlah_orang - 1) : antrean.jumlah_orang);
  const [saran, setSaran] = useState(null);
  const [mejaKosong, setMejaKosong] = useState(null);
  const [dipilih, setDipilih] = useState([]);
  const [galat, setGalat] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);

  // Saran meja + daftar meja kosong, diambil ulang setiap jumlah orang berubah
  useEffect(() => {
    let batal = false;
    Promise.all([
      api.get("/tables/suggest", { params: { jumlah_orang: jumlah } }),
      api.get("/tables", { params: { status: "kosong" } }),
    ])
      .then(([resSaran, resMeja]) => {
        if (batal) return;
        setSaran(resSaran.data.data);
        setMejaKosong(resMeja.data.data.items);
        setDipilih(resSaran.data.data.meja.map((m) => m.id));
        setGalat("");
      })
      .catch((error) => {
        if (!batal) setGalat(getErrorMessage(error));
      });
    return () => {
      batal = true;
    };
  }, [jumlah]);

  // Meja kosong dikelompokkan per area, urutan area mengikuti data dari backend
  const perArea = useMemo(() => {
    const kelompok = new Map();
    for (const m of mejaKosong ?? []) {
      if (!kelompok.has(m.area)) kelompok.set(m.area, []);
      kelompok.get(m.area).push(m);
    }
    return [...kelompok];
  }, [mejaKosong]);

  function pilih(id) {
    setDipilih((lama) => {
      if (lama.includes(id)) return lama.filter((x) => x !== id);
      if (lama.length >= MAKS_MEJA) return lama;
      return [...lama, id];
    });
  }

  async function dudukkan() {
    setSedangKirim(true);
    setGalat("");
    try {
      await api.post("/sessions", { table_ids: dipilih, jumlah_orang: jumlah, queue_entry_id: antrean.id });
      onSelesai(namaMeja);
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  const idSaran = saran?.meja.map((m) => m.id) ?? [];
  const sesuaiSaran = idSaran.length === dipilih.length && idSaran.every((id, i) => dipilih[i] === id);
  const mejaDipilih = dipilih.map((id) => mejaKosong?.find((m) => m.id === id)).filter(Boolean);
  const namaMeja = mejaDipilih.map((m) => m.nomor).join(" + ");
  const totalKursi = mejaDipilih.reduce((s, m) => s + m.kapasitas, 0);
  const bedaArea = new Set(mejaDipilih.map((m) => m.area)).size > 1;
  const kurangKursi = mejaDipilih.length > 0 && totalKursi < jumlah;

  return (
    <Dialog
      judul={`${sebagian ? "Hadir sebagian" : "Dudukkan"} ${antrean.nomor}`}
      keterangan={`${antrean.nama} · didaftarkan ${antrean.jumlah_orang} orang`}
      onTutup={onTutup}
      lebar="640px"
      kaki={
        <>
          {bedaArea ? (
            <p className="dudukkan__catatan dudukkan__catatan--galat">
              <Ikon nama="peringatan" />
              Meja yang digabung harus di area yang sama
            </p>
          ) : kurangKursi ? (
            <p className="dudukkan__catatan">
              <Ikon nama="peringatan" />
              Kursi terpilih {totalKursi}, kurang dari {jumlah} orang
            </p>
          ) : (
            <p className="dudukkan__ringkas angka">
              {mejaDipilih.length > 0
                ? `${namaMeja} · ${totalKursi} kursi untuk ${jumlah} orang`
                : `Pilih maksimal ${MAKS_MEJA} meja, yang pertama jadi meja utama`}
            </p>
          )}
          <button
            type="button"
            className="tombol tombol--utama tombol--besar tombol--penuh"
            onClick={dudukkan}
            disabled={sedangKirim || dipilih.length === 0 || bedaArea}
          >
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            {sedangKirim ? "Menyimpan" : dipilih.length === 0 ? "Pilih meja dulu" : `Dudukkan di ${namaMeja}`}
          </button>
        </>
      }
    >
      <div className="dudukkan__jumlah">
        <span id="dudukkan-jumlah" className="field__label">
          {sebagian ? "Yang sudah datang" : "Jumlah orang"}
        </span>
        <div className="stepper" role="group" aria-labelledby="dudukkan-jumlah">
          <button
            type="button"
            className="tombol tombol--garis"
            onClick={() => setJumlah((n) => Math.max(1, n - 1))}
            disabled={jumlah <= 1}
            aria-label="Kurangi satu orang"
          >
            <Ikon nama="kurang" />
          </button>
          <output aria-live="polite">{jumlah} orang</output>
          <button
            type="button"
            className="tombol tombol--garis"
            onClick={() => setJumlah((n) => Math.min(maksOrang, n + 1))}
            disabled={jumlah >= maksOrang}
            aria-label="Tambah satu orang"
          >
            <Ikon nama="tambah" />
          </button>
        </div>
      </div>

      {saran && (
        <div className="dudukkan__saran">
          {saran.tipe === "waiting_list" ? (
            <p>Belum ada meja kosong yang muat. Pilih meja manual atau tunggu meja dibersihkan.</p>
          ) : (
            <>
              <p>
                Saran sistem: <strong>{saran.meja.map((m) => m.nomor).join(" + ")}</strong>
                {saran.tipe === "gabung_meja" && <span className="teks-redup"> · gabung meja, {saran.total_kursi} kursi</span>}
              </p>
              {!sesuaiSaran && (
                <button type="button" className="tautan" onClick={() => setDipilih(idSaran)}>
                  Pakai saran
                </button>
              )}
            </>
          )}
        </div>
      )}

      {mejaKosong === null && !galat ? (
        <div className="dudukkan__meja" aria-busy="true" aria-label="Memuat meja">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} className="kerangka-muat" style={{ height: 64 }} />
          ))}
        </div>
      ) : mejaKosong?.length === 0 ? (
        <p className="teks-redup">Tidak ada meja kosong saat ini</p>
      ) : (
        perArea.map(([area, daftar]) => (
          <section key={area} className="dudukkan__area" aria-labelledby={`area-${area}`}>
            <h3 id={`area-${area}`}>
              {labelArea(area)} <span className="teks-redup angka">{daftar.length} kosong</span>
            </h3>
            <div className="dudukkan__meja">
              {daftar.map((m) => {
                const urut = dipilih.indexOf(m.id);
                const terpilih = urut >= 0;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="meja"
                    onClick={() => pilih(m.id)}
                    aria-pressed={terpilih}
                    disabled={!terpilih && dipilih.length >= MAKS_MEJA}
                  >
                    <span className="meja__nomor">{m.nomor}</span>
                    <span className="meja__kursi angka">{m.kapasitas} kursi</span>
                    {terpilih && dipilih.length > 1 && urut === 0 && <span className="meja__label">utama</span>}
                    {!terpilih && idSaran.includes(m.id) && <span className="meja__label">saran</span>}
                    {terpilih && <Ikon nama="centang" ukuran={16} className="meja__centang" />}
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}
    </Dialog>
  );
}
