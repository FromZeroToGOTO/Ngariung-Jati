import { useEffect, useMemo, useRef, useState } from "react";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import InputAngka from "./InputAngka";
import "./DialogDudukkan.css";

// POST /sessions: 1-10 meja (revisi 7 Des, dulu 4), meja pertama = meja utama. Saran tetap boleh diganti manual
const MAKS_MEJA = 10;

const labelArea = (area) => (area ? area.charAt(0).toUpperCase() + area.slice(1) : "Lainnya");

/**
 * Jendela "Pilih meja": GET /tables/suggest + GET /tables?status=kosong, lalu POST /sessions.
 * Meja saran langsung terpilih; penerima tamu boleh memilih meja kosong lain (saran hanya saran).
 *
 * - `antrean` diisi: antrean yang hadir (queue_entry_id ikut dikirim).
 *   sebagian = true: hanya sebagian rombongan yang datang dulu (jumlah < yang didaftarkan -> hadir_sebagian).
 * - `booking` diisi: tamu booking yang datang dan mejanya ada (booking_id ikut dikirim, booking jadi hadir).
 * - keduanya kosong: tamu langsung duduk tanpa antrean (walk-in, aturan BR-01: ada meja kosong -> langsung duduk).
 *   `mejaAwal` = meja yang diketuk di denah; dipilih lebih dulu menggantikan saran (sekali saat dibuka).
 * Antrean dengan pre-order (revisi 7 Des): TIDAK dikirim ke dapur saat mendudukkan. Dialog hanya memberi tahu;
 * tamu yang mengirim dari HP setelah scan QR meja + PIN (boleh mengubah isinya dulu), atau waiters atas persetujuan tamu.
 * onSelesai(namaMeja, preOrder) dipanggil setelah berhasil, mis. "M05 + M06". preOrder = null (tidak ada) atau
 * { menunggu: true, jumlah_item } (menunggu dikirim tamu).
 * Setelah duduk, dialog menampilkan PIN meja (K3) untuk disampaikan ke tamu; onSelesai dipanggil saat ditutup.
 */
export default function DialogDudukkan({ antrean = null, booking = null, mejaAwal = null, sebagian = false, onTutup, onSelesai }) {
  const maksOrang = sebagian ? antrean.jumlah_orang - 1 : 30;
  const [jumlah, setJumlah] = useState(() => {
    if (sebagian) return Math.max(1, antrean.jumlah_orang - 1);
    if (antrean) return antrean.jumlah_orang;
    if (booking) return booking.jumlah_orang;
    return Math.min(mejaAwal?.kapasitas ?? 4, maksOrang);
  });
  const [saran, setSaran] = useState(null);
  const [mejaKosong, setMejaKosong] = useState(null);
  const [dipilih, setDipilih] = useState([]);
  const [galat, setGalat] = useState("");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [hasil, setHasil] = useState(null); // { pin, namaMeja, infoPreOrder } setelah tamu duduk
  const mejaAwalBelumDipakai = useRef(Boolean(mejaAwal));

  // Saran meja + daftar meja kosong, diambil ulang setiap jumlah orang berubah
  useEffect(() => {
    let batal = false;
    Promise.all([
      api.get("/tables/suggest", { params: { jumlah_orang: jumlah } }),
      api.get("/tables", { params: { status: "kosong" } }),
    ])
      .then(([resSaran, resMeja]) => {
        if (batal) return;
        const kosong = resMeja.data.data.items;
        setSaran(resSaran.data.data);
        setMejaKosong(kosong);
        // Meja yang diketuk di denah dipakai sekali, selama masih kosong; setelah itu ikut saran
        if (mejaAwalBelumDipakai.current && kosong.some((m) => m.id === mejaAwal.id)) {
          setDipilih([mejaAwal.id]);
        } else {
          setDipilih(resSaran.data.data.meja.map((m) => m.id));
        }
        mejaAwalBelumDipakai.current = false;
        setGalat("");
      })
      .catch((error) => {
        if (!batal) setGalat(getErrorMessage(error));
      });
    return () => {
      batal = true;
    };
  }, [jumlah, mejaAwal]);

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
    let preOrder;
    let pin;
    try {
      const { data } = await api.post("/sessions", {
        table_ids: dipilih,
        jumlah_orang: jumlah,
        ...(antrean && { queue_entry_id: antrean.id }),
        ...(booking && { booking_id: booking.id }),
      });
      preOrder = data.data.pre_order;
      pin = data.data.pin;
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
      return;
    }

    // Tamu sudah duduk. Pre-order tidak dikirim di sini: tamu mengirimnya sendiri dari HP setelah scan meja
    const infoPreOrder = preOrder ? { menunggu: true, jumlah_item: preOrder.jumlah_item } : null;
    // Tampilkan PIN dulu supaya sempat dibacakan ke tamu; onSelesai saat dialog ditutup
    setHasil({ pin, namaMeja, infoPreOrder });
  }

  if (hasil) {
    const selesai = () => onSelesai(hasil.namaMeja, hasil.infoPreOrder);
    return (
      <Dialog
        judul="Tamu sudah duduk"
        keterangan={`Meja ${hasil.namaMeja}`}
        onTutup={selesai}
        lebar="480px"
        kaki={
          <button type="button" className="tombol tombol--utama tombol--besar tombol--penuh" onClick={selesai} autoFocus>
            Selesai
          </button>
        }
      >
        <div className="hasil-dudukkan">
          <p className="hasil-dudukkan__label">PIN meja untuk tamu</p>
          <p className="hasil-dudukkan__pin" aria-label={`PIN ${hasil.pin.split("").join(" ")}`}>
            {hasil.pin}
          </p>
          <p className="teks-redup">
            Sampaikan PIN ini ke tamu. Setelah scan QR di meja, tamu memasukkan PIN untuk memesan dari HP. PIN juga tampil
            di kartu meja dan di halaman waiters.
          </p>
          {hasil.infoPreOrder && (
            <p className="dudukkan__pre-order">
              <Ikon nama="info" ukuran={20} />
              <span>
                <strong>Tamu punya pre-order {hasil.infoPreOrder.jumlah_item} item</strong>
                <small>
                  Minta tamu scan QR meja: pre-order-nya muncul di HP, bisa diubah atau ditambah, lalu dikirim sendiri ke dapur.
                </small>
              </span>
            </p>
          )}
        </div>
      </Dialog>
    );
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
      judul={
        antrean
          ? `${sebagian ? "Hadir sebagian" : "Dudukkan"} ${antrean.nomor}`
          : booking
            ? `Dudukkan ${booking.kode}`
            : "Dudukkan tamu"
      }
      keterangan={
        antrean
          ? `${antrean.nama} · didaftarkan ${antrean.jumlah_orang} orang`
          : booking
            ? `${booking.nama} · booking ${booking.jumlah_orang} orang, pukul ${booking.jam.replace(":", ".")}`
            : "Tamu langsung duduk, tanpa antrean"
      }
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
          <span className="stepper__isi">
            <InputAngka nilai={jumlah} min={1} maks={maksOrang} onUbah={setJumlah} label="Jumlah orang, ketik angkanya" />
            <span aria-hidden="true">orang</span>
          </span>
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

      {antrean?.pre_order && (
        <p className="dudukkan__pre-order">
          <Ikon nama="info" ukuran={20} />
          <span>
            <strong>Tamu punya pre-order</strong>
            <small className="angka">
              {antrean.pre_order.jumlah_item} item · {formatRupiah(antrean.pre_order.total)} · dikirim tamu dari HP setelah scan
              meja (bisa diubah dulu)
            </small>
          </span>
        </p>
      )}

      {saran && (
        <div className="dudukkan__saran">
          {saran.tipe === "waiting_list" ? (
            <p>Belum ada meja kosong yang muat. Pilih meja manual atau tunggu ada meja yang dikosongkan.</p>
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
