import { useCallback, useEffect, useState } from "react";
import KerangkaStaf from "../components/KerangkaStaf";
import { useAuth } from "../context/AuthContext";
import { api, getErrorMessage } from "../lib/api";
import { formatRupiah } from "../lib/antrean";
import { PESAN_SESI_BERAKHIR, buatSoketStaf } from "../lib/socket";
import "./HalamanMenu.css";
import "./HalamanKetersediaanMenu.css";

// Ketersediaan menu untuk dapur dan waiters (/dapur/menu, /waiters/menu): tandai menu habis atau ada lagi.
//   Seluruh menu (semua ukuran): PATCH /menu/:id/availability
//   Satu ukuran (mis. Bakakak Besar): PATCH /menu-variants/:id/availability
// Perubahan langsung terlihat di menu pelanggan (event menu:ketersediaan). Perangkat dapur lain ikut berubah.

/** Tulisan tombol: "Menyimpan..." saat dikirim, selain itu sesuai keadaan sekarang */
function labelTombol(sedangKirim, tersedia, saatTersedia, saatHabis) {
  if (sedangKirim) return "Menyimpan...";
  return tersedia ? saatTersedia : saatHabis;
}

export default function HalamanKetersediaanMenu() {
  const { tandaiSesiBerakhir, cekSesi } = useAuth();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [cari, setCari] = useState("");
  const [hanyaHabis, setHanyaHabis] = useState(false);
  const [sedangUbah, setSedangUbah] = useState(null); // "menu:12" / "varian:30"

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/menu");
      setData(res.data);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  useEffect(() => {
    const socket = buatSoketStaf();
    let jedaSambung;
    socket.on("connect", () => void muat());
    socket.on("disconnect", (alasan) => {
      if (alasan === "io server disconnect") void cekSesi();
    });
    socket.on("connect_error", (err) => {
      if (err.message === PESAN_SESI_BERAKHIR) tandaiSesiBerakhir();
      else jedaSambung = setTimeout(() => socket.connect(), 3000);
    });
    socket.on("menu:ketersediaan", () => void muat());
    socket.connect();
    const pertama = setTimeout(() => void muat(), 0);
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      clearTimeout(jedaSambung);
      clearTimeout(pertama);
    };
  }, [muat, cekSesi, tandaiSesiBerakhir]);

  async function ubah(kunci, url, tersedia) {
    setSedangUbah(kunci);
    try {
      await api.patch(url, { tersedia });
      await muat();
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setSedangUbah(null);
    }
  }

  const semua = (data?.kategori ?? []).flatMap((k) => k.items);
  const jumlahHabis = semua.filter((m) => !m.bisa_dipesan || m.varian.some((v) => !v.tersedia)).length;
  const kataCari = cari.trim().toLowerCase();
  const kategori = (data?.kategori ?? [])
    .map((k) => ({
      ...k,
      items: k.items.filter(
        (m) =>
          (!kataCari || m.nama.toLowerCase().includes(kataCari)) &&
          (!hanyaHabis || !m.tersedia || m.varian.some((v) => !v.tersedia)),
      ),
    }))
    .filter((k) => k.items.length);

  return (
    <KerangkaStaf judul="Ketersediaan menu">
      <section className="kartu menu__filter" aria-label="Cari menu">
        <p>
          Tekan <strong>Habis</strong> saat bahan menu habis. Menu pelanggan langsung menampilkan label
          &quot;Habis&quot;. Tekan <strong>Ada lagi</strong> kalau sudah tersedia.
        </p>
        <div className="field">
          <label htmlFor="cari-ketersediaan">Cari menu</label>
          <input
            id="cari-ketersediaan"
            type="search"
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            placeholder="Misalnya: belut"
            autoComplete="off"
          />
        </div>
        <div className="menu__chips">
          <button type="button" className="menu__chip" aria-pressed={hanyaHabis} onClick={() => setHanyaHabis((x) => !x)}>
            Hanya yang habis ({jumlahHabis})
          </button>
        </div>
      </section>

      {galat && (
        <p className="pesan-error stok__pesan" role="alert">
          {galat}
        </p>
      )}
      {!data && !galat && <p className="kartu teks-redup stok__pesan">Memuat menu...</p>}
      {data && kategori.length === 0 && (
        <p className="kartu teks-redup stok__pesan">
          {hanyaHabis ? "Tidak ada menu yang habis." : "Tidak ada menu yang cocok."}
        </p>
      )}

      {kategori.map((k) => (
        <section key={k.kategori} className="kartu stok__kategori" aria-labelledby={`stok-${k.kategori}`}>
          <h2 id={`stok-${k.kategori}`} className="menu__subjudul">
            {k.label}
          </h2>
          <ul className="menu__daftar">
            {k.items.map((m) => {
              const kunci = `menu:${m.id}`;
              const banyakUkuran = m.varian.length > 1;
              return (
                <li key={m.id} className={`stok__item${m.tersedia ? "" : " stok__item--habis"}`}>
                  <div className="stok__baris">
                    <div className="menu__isi">
                      <p className="menu__nama">
                        {m.nama}
                        {!m.tersedia && <span className="chip menu__habis">Habis</span>}
                      </p>
                      {!banyakUkuran && <p className="menu__deskripsi">{formatRupiah(m.varian[0]?.harga ?? 0)}</p>}
                    </div>
                    <button
                      type="button"
                      className={`tombol ${m.tersedia ? "tombol--garis" : "tombol--utama"} stok__tombol`}
                      onClick={() => ubah(kunci, `/menu/${m.id}/availability`, !m.tersedia)}
                      disabled={sedangUbah === kunci}
                    >
                      {labelTombol(sedangUbah === kunci, m.tersedia, banyakUkuran ? "Habis semua" : "Habis", "Ada lagi")}
                    </button>
                  </div>
                  {banyakUkuran && m.tersedia && (
                    <ul className="stok__ukuran" aria-label={`Ukuran ${m.nama}`}>
                      {m.varian.map((v) => {
                        const kunciVarian = `varian:${v.id}`;
                        return (
                          <li key={v.id}>
                            <span className={v.tersedia ? "" : "stok__ukuran-habis"}>
                              {v.nama} · {formatRupiah(v.harga)}
                              {!v.tersedia && " (habis)"}
                            </span>
                            <button
                              type="button"
                              className={`tombol ${v.tersedia ? "tombol--lembut" : "tombol--utama"} stok__tombol`}
                              onClick={() => ubah(kunciVarian, `/menu-variants/${v.id}/availability`, !v.tersedia)}
                              disabled={sedangUbah === kunciVarian}
                            >
                              {labelTombol(sedangUbah === kunciVarian, v.tersedia, `${v.nama} habis`, `${v.nama} ada lagi`)}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </KerangkaStaf>
  );
}
