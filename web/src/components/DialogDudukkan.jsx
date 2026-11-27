import { useEffect, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import "./DialogDudukkan.css";

const MAKS_MEJA = 4; // POST /sessions: 1-4 meja, meja pertama = meja utama

/**
 * Jendela "Pilih meja" saat antrean hadir: GET /tables/suggest + GET /tables?status=kosong, lalu POST /sessions.
 * Meja saran langsung terpilih; penerima tamu boleh memilih meja kosong lain (saran hanya saran).
 * sebagian = true: hanya sebagian grup yang datang dulu (jumlah < yang didaftarkan -> hadir_sebagian).
 */
export default function DialogDudukkan({ antrean, sebagian, onTutup, onSelesai }) {
  const maksOrang = sebagian ? antrean.jumlah_orang - 1 : 30;
  const [jumlah, setJumlah] = useState(sebagian ? Math.max(1, antrean.jumlah_orang - 1) : antrean.jumlah_orang);
  const [saran, setSaran] = useState(null);
  const [mejaKosong, setMejaKosong] = useState([]);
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

  // Esc menutup jendela
  useEffect(() => {
    const tutupDenganEsc = (e) => {
      if (e.key === "Escape") onTutup();
    };
    document.addEventListener("keydown", tutupDenganEsc);
    return () => document.removeEventListener("keydown", tutupDenganEsc);
  }, [onTutup]);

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
      onSelesai();
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  const mejaDipilih = dipilih.map((id) => mejaKosong.find((m) => m.id === id)).filter(Boolean);
  const totalKursi = mejaDipilih.reduce((s, m) => s + m.kapasitas, 0);
  const bedaArea = new Set(mejaDipilih.map((m) => m.area)).size > 1;

  return (
    <div className="dialog-latar" onClick={onTutup}>
      <div
        className="dialog kartu"
        role="dialog"
        aria-modal="true"
        aria-labelledby="judul-dudukkan"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog__kepala">
          <h2 id="judul-dudukkan">
            {sebagian ? "Hadir sebagian" : "Hadir"} · {antrean.nomor}
          </h2>
          <button type="button" className="dialog__tutup" onClick={onTutup} aria-label="Tutup">
            ×
          </button>
        </div>
        <p className="teks-redup">
          {antrean.nama} · didaftarkan {antrean.jumlah_orang} orang
        </p>

        <div className="dialog__jumlah">
          <span>{sebagian ? "Yang sudah datang" : "Jumlah orang"}</span>
          <div>
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => setJumlah((n) => Math.max(1, n - 1))}
              disabled={jumlah <= 1}
              aria-label="Kurangi"
            >
              −
            </button>
            <output aria-live="polite">{jumlah} orang</output>
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => setJumlah((n) => Math.min(maksOrang, n + 1))}
              disabled={jumlah >= maksOrang}
              aria-label="Tambah"
            >
              +
            </button>
          </div>
        </div>

        {saran && (
          <p className="dialog__saran">
            {saran.tipe === "waiting_list" ? (
              "Belum ada meja kosong yang muat. Pilih meja manual atau tunggu meja dibersihkan."
            ) : (
              <>
                Saran: <strong>{saran.meja.map((m) => m.nomor).join(" + ")}</strong>
                {saran.tipe === "gabung_meja" && ` (gabung meja, ${saran.total_kursi} kursi)`}
              </>
            )}
          </p>
        )}

        <p className="dialog__label">Meja kosong (pilih maks {MAKS_MEJA}, yang pertama = meja utama)</p>
        {mejaKosong.length === 0 ? (
          <p className="teks-redup">Tidak ada meja kosong.</p>
        ) : (
          <div className="dialog__meja">
            {mejaKosong.map((m) => {
              const urut = dipilih.indexOf(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  className={"dialog__meja-item" + (urut >= 0 ? " dialog__meja-item--dipilih" : "")}
                  onClick={() => pilih(m.id)}
                  aria-pressed={urut >= 0}
                >
                  <strong>{m.nomor}</strong>
                  <span>
                    {m.kapasitas} kursi · {m.area}
                  </span>
                  {urut === 0 && dipilih.length > 1 && <small>utama</small>}
                </button>
              );
            })}
          </div>
        )}

        {mejaDipilih.length > 0 && totalKursi < jumlah && (
          <p className="dialog__peringatan">
            Kursi terpilih {totalKursi}, kurang dari {jumlah} orang.
          </p>
        )}
        {bedaArea && <p className="dialog__peringatan">Meja yang digabung harus di area yang sama.</p>}
        {galat && (
          <p className="pesan-error" role="alert">
            {galat}
          </p>
        )}

        <button
          type="button"
          className="tombol tombol--utama tombol--penuh"
          onClick={dudukkan}
          disabled={sedangKirim || dipilih.length === 0 || bedaArea}
        >
          {sedangKirim
            ? "Menyimpan..."
            : dipilih.length === 0
              ? "Pilih meja dulu"
              : `Dudukkan di ${mejaDipilih.map((m) => m.nomor).join(" + ")}`}
        </button>
      </div>
    </div>
  );
}
