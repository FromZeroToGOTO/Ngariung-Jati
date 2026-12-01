import { useEffect, useMemo, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { LABEL_KATEGORI, namaUkuran } from "../lib/stok";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import InputAngka from "./InputAngka";
import "./DialogAturStok.css";

// Pilih ukuran menu yang dihitung stoknya (dapur, manager): GET /stock?semua=true,
// PATCH /stock/:id { aksi: "aktifkan", jumlah } atau { aksi: "nonaktifkan" }.
// Berhenti dihitung = tanpa batas (1 Des): kalau stoknya sedang 0, menu itu bisa dipesan lagi.

const STOK_AWAL = 10;

export default function DialogAturStok({ onBerubah, onTutup }) {
  const [items, setItems] = useState(null);
  const [galat, setGalat] = useState("");
  const [cari, setCari] = useState("");
  const [buka, setBuka] = useState(null); // { id, aksi: "aktifkan" | "nonaktifkan" }
  const [stokAwal, setStokAwal] = useState(STOK_AWAL);
  const [sedang, setSedang] = useState(false);

  const ambil = () => api.get("/stock", { params: { semua: true } }).then(({ data }) => data.data.items);

  useEffect(() => {
    let batal = false;
    ambil()
      .then((hasil) => !batal && setItems(hasil))
      .catch((error) => !batal && setGalat(getErrorMessage(error)));
    return () => {
      batal = true;
    };
  }, []);

  const perKategori = useMemo(() => {
    const kata = cari.trim().toLowerCase();
    const kelompok = new Map();
    for (const i of items ?? []) {
      if (kata && !namaUkuran(i).toLowerCase().includes(kata)) continue;
      kelompok.set(i.kategori, [...(kelompok.get(i.kategori) ?? []), i]);
    }
    return [...kelompok.entries()];
  }, [items, cari]);

  function bukaBaris(id, aksi) {
    setBuka({ id, aksi });
    setStokAwal(STOK_AWAL);
    setGalat("");
  }

  async function simpan(item) {
    setSedang(true);
    setGalat("");
    try {
      const body = buka.aksi === "aktifkan" ? { aksi: "aktifkan", jumlah: stokAwal } : { aksi: "nonaktifkan" };
      await api.patch(`/stock/${item.menu_variant_id}`, body);
      setBuka(null);
      setItems(await ambil());
      onBerubah(buka.aksi === "aktifkan" ? `${namaUkuran(item)} mulai dihitung, stok ${stokAwal} porsi` : `${namaUkuran(item)} tidak dihitung lagi`);
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setSedang(false);
    }
  }

  return (
    <Dialog
      judul="Atur menu yang dihitung stoknya"
      keterangan="Menu yang tidak dihitung dianggap tanpa batas. Cukup hitung menu yang sering habis, mis. bakakak, nila, belut."
      onTutup={onTutup}
      lebar="560px"
    >
      <div className="field">
        <label className="field__label" htmlFor="cari-stok">
          Cari menu
        </label>
        <input id="cari-stok" value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Mis. nila" autoComplete="off" />
      </div>

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      {items === null ? (
        <p className="teks-redup">
          <span className="spinner" aria-hidden="true" /> Memuat menu
        </p>
      ) : perKategori.length === 0 ? (
        <p className="teks-redup">Menu tidak ditemukan.</p>
      ) : (
        perKategori.map(([kategori, daftar]) => (
          <section key={kategori} className="atur-stok">
            <h3 className="atur-stok__judul">{LABEL_KATEGORI[kategori] ?? kategori}</h3>
            <ul className="atur-stok__daftar">
              {daftar.map((i) => {
                const dihitung = i.stok !== null;
                const terbuka = buka?.id === i.menu_variant_id;
                return (
                  <li key={i.menu_variant_id} className="atur-stok__baris">
                    <div className="atur-stok__kepala">
                      <span>
                        {namaUkuran(i)}
                        {dihitung && <span className="teks-redup angka"> · {i.stok} porsi</span>}
                      </span>
                      {!terbuka && (
                        <button
                          type="button"
                          className={"tautan" + (dihitung ? " tautan--netral" : "")}
                          onClick={() => bukaBaris(i.menu_variant_id, dihitung ? "nonaktifkan" : "aktifkan")}
                        >
                          {dihitung ? "Berhenti hitung" : "Mulai hitung"}
                        </button>
                      )}
                    </div>
                    {terbuka && (
                      <div className="atur-stok__form">
                        {buka.aksi === "aktifkan" ? (
                          <label className="atur-stok__stok-awal">
                            <span>Stok awal</span>
                            <InputAngka nilai={stokAwal} min={0} maks={1000} onUbah={setStokAwal} label={`Stok awal ${namaUkuran(i)}`} />
                            <span className="teks-redup">porsi</span>
                          </label>
                        ) : (
                          <p className="teks-redup">
                            {i.stok === 0
                              ? "Stok sedang habis. Setelah berhenti dihitung, menu ini bisa dipesan lagi tanpa batas. Tandai habis di halaman Menu habis kalau memang belum ada."
                              : "Setelah berhenti dihitung, menu ini tanpa batas dan tidak tampil lagi di tab Stok."}
                          </p>
                        )}
                        <div className="atur-stok__tombol">
                          <button type="button" className="tombol tombol--garis" onClick={() => setBuka(null)} disabled={sedang}>
                            Batal
                          </button>
                          <button type="button" className="tombol tombol--utama" onClick={() => void simpan(i)} disabled={sedang}>
                            {sedang && <span className="spinner" aria-hidden="true" />}
                            {buka.aksi === "aktifkan" ? "Mulai hitung" : "Berhenti hitung"}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </Dialog>
  );
}
