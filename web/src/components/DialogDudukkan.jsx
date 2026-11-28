import { useEffect, useRef, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import "./DialogDudukkan.css";

const MAKS_MEJA = 4; // POST /sessions: 1-4 meja, meja pertama = meja utama

/**
 * Jendela "Pilih meja": GET /tables/suggest + GET /tables?status=kosong, lalu POST /sessions.
 * Meja saran langsung terpilih; penerima tamu boleh memilih meja kosong lain (saran hanya saran).
 *
 * Dua pemakaian:
 *   - antrean diisi: antrean yang dipanggil hadir (dari dashboard antrean).
 *     sebagian = true: hanya sebagian grup yang datang dulu (jumlah < yang didaftarkan -> hadir_sebagian).
 *   - booking diisi: tamu booking datang dan ada meja kosong (dari halaman booking), POST /sessions + booking_id.
 *   - keduanya kosong: tamu datang langsung tanpa antrean saat ada meja kosong (dari halaman meja).
 *     mejaAwal = meja yang diketuk, langsung terpilih saat jendela dibuka.
 */
export default function DialogDudukkan({
  antrean = null,
  booking = null,
  sebagian = false,
  mejaAwal = null,
  onTutup,
  onSelesai,
}) {
  const maksOrang = sebagian ? antrean.jumlah_orang - 1 : 30;
  let jumlahAwal = mejaAwal?.kapasitas ?? 2;
  if (antrean) jumlahAwal = sebagian ? Math.max(1, antrean.jumlah_orang - 1) : antrean.jumlah_orang;
  if (booking) jumlahAwal = booking.jumlah_orang;
  const [jumlah, setJumlah] = useState(jumlahAwal);
  const mejaAwalBelumDipakai = useRef(Boolean(mejaAwal));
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
        // Pertama kali dibuka dari meja yang diketuk: meja itu yang terpilih. Setelah jumlah orang diubah: ikut saran
        if (mejaAwalBelumDipakai.current) {
          mejaAwalBelumDipakai.current = false;
          setDipilih([mejaAwal.id]);
        } else {
          setDipilih(resSaran.data.data.meja.map((m) => m.id));
        }
        setGalat("");
      })
      .catch((error) => {
        if (!batal) setGalat(getErrorMessage(error));
      });
    return () => {
      batal = true;
    };
  }, [jumlah, mejaAwal]);

  // <dialog> bawaan browser: showModal() memberi latar gelap, mengunci fokus, dan Esc memicu "cancel"
  const refDialog = useRef(null);
  useEffect(() => {
    const dialog = refDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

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
      await api.post("/sessions", {
        table_ids: dipilih,
        jumlah_orang: jumlah,
        ...(antrean && { queue_entry_id: antrean.id }),
        ...(booking && { booking_id: booking.id }),
      });
      onSelesai();
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  const mejaDipilih = dipilih.map((id) => mejaKosong.find((m) => m.id === id)).filter(Boolean);
  const totalKursi = mejaDipilih.reduce((s, m) => s + m.kapasitas, 0);
  const bedaArea = new Set(mejaDipilih.map((m) => m.area)).size > 1;

  // saran masih null = data meja belum pernah datang (memuat, atau gagal dimuat)
  const sedangMemuat = saran === null && !galat;

  let labelTombol = `Dudukkan di ${mejaDipilih.map((m) => m.nomor).join(" + ")}`;
  if (dipilih.length === 0) labelTombol = "Pilih meja dulu";
  if (sedangMemuat) labelTombol = "Memuat meja...";
  if (sedangKirim) labelTombol = "Menyimpan...";

  let isiMeja;
  if (saran === null) {
    isiMeja = sedangMemuat && <p className="teks-redup">Memuat meja kosong...</p>;
  } else if (mejaKosong.length === 0) {
    isiMeja = (
      <p className="teks-redup">
        Tidak ada meja kosong. Tunggu sampai ada meja yang selesai dibersihkan, lalu buka jendela ini lagi.
      </p>
    );
  } else {
    isiMeja = (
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
    );
  }

  return (
    // Klik di latar gelap (di luar isi) menutup jendela: target klik = elemen <dialog> itu sendiri
    <dialog
      ref={refDialog}
      className="dialog"
      aria-labelledby="judul-dudukkan"
      onCancel={(e) => {
        e.preventDefault();
        onTutup();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onTutup();
      }}
    >
      <div className="dialog__isi">
        <div className="dialog__kepala">
          <h2 id="judul-dudukkan">
            {antrean && (
              <>
                {sebagian ? "Hadir sebagian" : "Hadir"} · <span className="nomor-antrean">{antrean.nomor}</span>
              </>
            )}
            {booking && (
              <>
                Booking · <span className="nomor-antrean">{booking.kode}</span>
              </>
            )}
            {!antrean && !booking && "Dudukkan tamu"}
          </h2>
          <button type="button" className="dialog__tutup" onClick={onTutup} aria-label="Tutup">
            ×
          </button>
        </div>
        <p className="teks-redup">
          {antrean && `${antrean.nama} · didaftarkan ${antrean.jumlah_orang} orang`}
          {booking && `${booking.nama} · booking ${booking.jumlah_orang} orang`}
          {!antrean && !booking && "Tamu datang langsung, tanpa nomor antrean."}
        </p>

        <div className="dialog__jumlah">
          <span>{sebagian ? "Yang sudah datang" : "Jumlah orang"}</span>
          <div>
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => setJumlah((n) => Math.max(1, n - 1))}
              disabled={jumlah <= 1}
              aria-label="Kurangi jumlah orang"
            >
              −
            </button>
            <output aria-live="polite">{jumlah} orang</output>
            <button
              type="button"
              className="tombol tombol--garis"
              onClick={() => setJumlah((n) => Math.min(maksOrang, n + 1))}
              disabled={jumlah >= maksOrang}
              aria-label="Tambah jumlah orang"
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
        {isiMeja}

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
          disabled={sedangKirim || sedangMemuat || dipilih.length === 0 || bedaArea}
        >
          {labelTombol}
        </button>
      </div>
    </dialog>
  );
}
