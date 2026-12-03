import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import "./UlasanMenu.css";

// Rating dan ulasan per menu untuk pelanggan (kontrak API kelompok E):
// - menu.rating = { rata_rata, jumlah } dari GET /public/menu (null = belum ada ulasan)
// - teks ulasan diambil saat "Lihat ulasan" ditekan: GET /public/menu/:id/reviews (terbaru di atas, per 10)

const PER_MUAT = 10;
const formatTanggalUlasan = (iso) =>
  new Date(iso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" });
const satuDesimal = (n) => n.toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Bintang kecil terisi sebanyak `nilai` (1-5), untuk satu ulasan */
function BintangKecil({ nilai }) {
  return (
    <span className="bintang-kecil" role="img" aria-label={`${nilai} dari 5 bintang`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Ikon key={n} nama="bintang" ukuran={14} className={n <= nilai ? "bintang-kecil--isi" : undefined} />
      ))}
    </span>
  );
}

/**
 * Baris rating di bawah deskripsi menu: "★ 4,6 (12) · Lihat ulasan". Tidak tampil kalau belum ada ulasan.
 * Menekannya membuka daftar ulasan menu itu.
 */
export function RatingMenu({ menu }) {
  const [buka, setBuka] = useState(false);
  if (!menu.rating) return null;
  return (
    <>
      <button
        type="button"
        className="rating-menu"
        onClick={() => setBuka(true)}
        aria-label={`Rating ${satuDesimal(menu.rating.rata_rata)} dari 5, ${menu.rating.jumlah} ulasan. Lihat ulasan ${menu.nama}`}
      >
        <Ikon nama="bintang" ukuran={14} className="bintang-kecil--isi" />
        <span className="rating-menu__angka angka">{satuDesimal(menu.rating.rata_rata)}</span>
        <span className="rating-menu__jumlah angka">({menu.rating.jumlah})</span>
        <span className="rating-menu__lihat">Lihat ulasan</span>
      </button>
      {buka && <DialogUlasanMenu menu={menu} onTutup={() => setBuka(false)} />}
    </>
  );
}

/** Daftar ulasan tertulis satu menu, terbaru di atas, dengan "Muat lagi" */
function DialogUlasanMenu({ menu, onTutup }) {
  const [daftar, setDaftar] = useState(null);
  const [total, setTotal] = useState(0);
  const [halaman, setHalaman] = useState(0);
  const [sedang, setSedang] = useState(false);
  const [galat, setGalat] = useState("");

  const muat = useCallback(
    async (page) => {
      setSedang(true);
      setGalat("");
      try {
        const { data } = await api.get(`/public/menu/${menu.id}/reviews`, { params: { page, limit: PER_MUAT } });
        setDaftar((lama) => (page === 1 ? data.data.items : [...(lama ?? []), ...data.data.items]));
        setTotal(data.data.meta.total);
        setHalaman(page);
      } catch (error) {
        setGalat(getErrorMessage(error));
      } finally {
        setSedang(false);
      }
    },
    [menu.id],
  );

  // Pemuatan pertama dijadwalkan (bukan langsung di dalam efek), sama dengan halaman lain
  useEffect(() => {
    const pertama = setTimeout(() => void muat(1), 0);
    return () => clearTimeout(pertama);
  }, [muat]);

  return (
    <Dialog judul={`Ulasan ${menu.nama}`} onTutup={onTutup}>
      <div className="ulasan-dialog">
        <p className="ulasan-dialog__ringkas">
          <Ikon nama="bintang" ukuran={20} className="bintang-kecil--isi" />
          <span className="angka">{satuDesimal(menu.rating.rata_rata)}</span>
          <span className="teks-redup">dari {menu.rating.jumlah} penilaian</span>
        </p>

        {galat && (
          <div className="pesan-error" role="alert">
            <Ikon nama="peringatan" />
            <span>{galat}</span>
            <button type="button" className="tautan" onClick={() => void muat(1)}>
              Coba lagi
            </button>
          </div>
        )}

        {daftar === null && !galat ? (
          <p className="memeriksa" role="status">
            <span className="spinner" aria-hidden="true" />
            Memuat ulasan
          </p>
        ) : daftar?.length === 0 ? (
          <p className="teks-redup">Belum ada ulasan tertulis untuk menu ini, baru penilaian bintang.</p>
        ) : (
          <ul className="ulasan-dialog__daftar">
            {daftar?.map((u) => (
              <li key={u.id}>
                <div className="ulasan-dialog__kepala">
                  <BintangKecil nilai={u.rating} />
                  <span className="teks-redup">{formatTanggalUlasan(u.waktu)}</span>
                </div>
                <p className="ulasan-dialog__teks">{u.ulasan}</p>
              </li>
            ))}
          </ul>
        )}

        {daftar && daftar.length < total && (
          <button type="button" className="tombol tombol--garis tombol--penuh" disabled={sedang} onClick={() => void muat(halaman + 1)}>
            {sedang && <span className="spinner" aria-hidden="true" />}
            Muat lagi
          </button>
        )}
      </div>
    </Dialog>
  );
}
