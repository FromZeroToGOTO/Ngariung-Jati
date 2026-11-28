import { useCallback, useMemo, useState } from "react";
import { AngkaKartu } from "../components/DasborStaf";
import Ikon from "../components/Ikon";
import { AlatMenu, DaftarMenu, ItemMenu, useSaringMenu } from "../components/KatalogMenu";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import { terapkanKetersediaan, ubahKetersediaanLokal } from "../lib/menu";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanMenuHabis.css";

// Tandai menu habis / ada lagi (FR-KDS-04): dapur, waiters, manager.
// GET /menu; PATCH /menu/:id/availability (semua ukuran) dan /menu-variants/:id/availability (satu ukuran).
// Perubahan langsung terlihat di menu pelanggan dan layar staf lain lewat event menu:ketersediaan.

export default function HalamanMenuHabis() {
  const { tampilkan } = useToast();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [sedangUbah, setSedangUbah] = useState(null); // "menu-12" atau "varian-30"
  const saring = useSaringMenu(data);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/menu");
      setData(res.data);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  useMuatOtomatis(muat, 60_000);
  const tersambung = useSoketStaf(
    { "menu:ketersediaan": (kabar) => setData((lama) => terapkanKetersediaan(lama, kabar)) },
    () => void muat(),
  );

  async function ubah(menu, varian, tersedia) {
    const kunci = varian ? `varian-${varian.id}` : `menu-${menu.id}`;
    const nama = varian ? `${menu.nama} ${varian.nama}` : menu.nama;
    setSedangUbah(kunci);
    try {
      await api.patch(varian ? `/menu-variants/${varian.id}/availability` : `/menu/${menu.id}/availability`, { tersedia });
      setData((lama) => ubahKetersediaanLokal(lama, menu.id, varian?.id, tersedia));
      tampilkan(tersedia ? `${nama} ada lagi` : `${nama} ditandai habis`);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      setSedangUbah(null);
    }
  }

  const ringkasan = useMemo(() => {
    const semua = data?.kategori.flatMap((k) => k.items) ?? [];
    return {
      total: semua.length,
      habis: semua.filter((m) => !m.bisa_dipesan).length,
      ukuranHabis: semua.filter((m) => m.bisa_dipesan).flatMap((m) => m.varian).filter((v) => !v.bisa_dipesan).length,
    };
  }, [data]);

  return (
    <KerangkaStaf
      judul="Menu habis"
      keterangan={
        <>
          <span>Yang ditandai habis langsung tidak bisa dipesan</span>
          <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
            {tersambung ? "Tersambung" : "Menyambungkan"}
          </span>
        </>
      }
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

      <section className="ringkasan" aria-label="Ringkasan menu">
        <AngkaKartu label="Menu habis" nilai={data ? ringkasan.habis : null} sub={`dari ${ringkasan.total} menu`} perhatian={ringkasan.habis > 0} />
        <AngkaKartu label="Ukuran habis" nilai={data ? ringkasan.ukuranHabis : null} sub="menunya masih ada" />
        <AngkaKartu label="Bisa dipesan" nilai={data ? ringkasan.total - ringkasan.habis : null} sub="menu" />
      </section>

      <AlatMenu data={data} saring={saring} modus="staf" lengket={false} />

      <DaftarMenu
        tampil={saring.tampil}
        saring={saring}
        renderItem={(menu) => (
          <ItemMenu
            key={menu.id}
            menu={menu}
            labelHabis={false}
            aksi={
              <Sakelar
                nyala={menu.tersedia}
                label={menu.nama}
                sibuk={sedangUbah === `menu-${menu.id}`}
                onUbah={(tersedia) => void ubah(menu, null, tersedia)}
              />
            }
            varian={
              menu.varian.length > 1 && (
                <ul className="ukuran-menu">
                  {menu.varian.map((v) => (
                    <li key={v.id}>
                      <span className={"angka" + (v.tersedia ? "" : " ukuran-menu--habis")}>
                        {v.nama} · {formatRupiah(v.harga)}
                      </span>
                      <Sakelar
                        kecil
                        nyala={v.tersedia}
                        label={`${menu.nama} ukuran ${v.nama}`}
                        sibuk={sedangUbah === `varian-${v.id}`}
                        nonaktif={!menu.tersedia}
                        onUbah={(tersedia) => void ubah(menu, v, tersedia)}
                      />
                    </li>
                  ))}
                </ul>
              )
            }
          />
        )}
      />
    </KerangkaStaf>
  );
}

/** Sakelar Ada/Habis. role="switch": pembaca layar menyebut "nama, aktif/tidak aktif" */
function Sakelar({ nyala, label, sibuk, nonaktif = false, kecil = false, onUbah }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={nyala}
      aria-label={`${label} tersedia`}
      className={"sakelar" + (kecil ? " sakelar--kecil" : "") + (nyala ? " sakelar--nyala" : "")}
      onClick={() => onUbah(!nyala)}
      disabled={sibuk || nonaktif}
      title={nonaktif ? "Menu ini sedang ditandai habis semua ukuran" : undefined}
    >
      <span className="sakelar__teks">{sibuk ? "Menyimpan" : nyala ? "Ada" : "Habis"}</span>
      <span className="sakelar__rel" aria-hidden="true">
        <span className="sakelar__bulat" />
      </span>
    </button>
  );
}
