import { useCallback, useMemo, useState } from "react";
import { AngkaKartu, Kosong } from "../components/DasborStaf";
import DialogAturStok from "../components/DialogAturStok";
import DialogUbahStok from "../components/DialogUbahStok";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import { LABEL_KATEGORI, LABEL_TINGKAT, namaUkuran } from "../lib/stok";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanStok.css";

// Stok porsi per ukuran menu (migration 013): semua staf melihat sisa stok supaya bisa memberi tahu tamu sebelum
// memesan. GET /stock; real-time stok:berubah -> data diambil ulang. Warna per tingkat: <=15 menipis (kuning),
// <=10 rendah (oranye), <=5 kritis (merah), 0 habis. Pelanggan tidak pernah melihat halaman ini.
// Dapur dan manager: tambah, kurangi, habiskan per ukuran (PATCH /stock/:id).

const SARING = [
  { nilai: "semua", label: "Semua" },
  { nilai: "menipis", label: "Menipis (≤ 15)" },
  { nilai: "habis", label: "Habis" },
];
const MENIPIS = new Set(["menipis", "rendah", "kritis"]);

const PERAN_UBAH = new Set(["dapur", "manager"]);
const TOAST = { tambah: "ditambah", kurangi: "dikurangi", habiskan: "dihabiskan" };

export default function HalamanStok() {
  const { user } = useAuth();
  const { tampilkan } = useToast();
  const bisaUbah = PERAN_UBAH.has(user?.peran);
  const [ubahStok, setUbahStok] = useState(null); // { item, aksi }
  const [bukaAtur, setBukaAtur] = useState(false);
  const [data, setData] = useState(null); // { items, ringkasan }
  const [galat, setGalat] = useState("");
  const [saring, setSaring] = useState("semua");

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/stock");
      setData(res.data);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  async function kirimUbah(body) {
    const { item } = ubahStok;
    const { data: res } = await api.patch(`/stock/${item.menu_variant_id}`, body);
    setUbahStok(null);
    tampilkan(`Stok ${namaUkuran(item)} ${TOAST[body.aksi]}, sisa ${res.data.stok} porsi`);
    await muat();
  }

  const muatSebentarLagi = useMuatOtomatis(muat, 60_000);
  const tersambung = useSoketStaf({ "stok:berubah": muatSebentarLagi }, () => void muat());

  const ringkasan = data?.ringkasan;
  const jumlahMenipis = (ringkasan?.menipis ?? 0) + (ringkasan?.rendah ?? 0) + (ringkasan?.kritis ?? 0);

  // Dikelompokkan per kategori, urutan dari backend (kategori lalu nama menu)
  const perKategori = useMemo(() => {
    const tampil = (data?.items ?? []).filter(
      (i) => saring === "semua" || (saring === "habis" ? i.tingkat === "habis" : MENIPIS.has(i.tingkat)),
    );
    const kelompok = new Map();
    for (const i of tampil) kelompok.set(i.kategori, [...(kelompok.get(i.kategori) ?? []), i]);
    return [...kelompok.entries()];
  }, [data, saring]);

  return (
    <KerangkaStaf
      aksi={
        bisaUbah && (
          <button type="button" className="tombol tombol--garis" onClick={() => setBukaAtur(true)}>
            <Ikon nama="gerigi" />
            Atur menu yang dihitung
          </button>
        )
      }
      judul="Stok"
      keterangan={
        <>
          <span>Sisa porsi per ukuran menu</span>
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

      <section className="ringkasan" aria-label="Ringkasan stok">
        <AngkaKartu label="Dihitung" nilai={ringkasan?.dihitung} sub="ukuran menu" />
        <AngkaKartu label="Menipis" nilai={data ? jumlahMenipis : undefined} sub="sisa ≤ 15 porsi" perhatian={jumlahMenipis > 0} />
        <AngkaKartu label="Habis" nilai={ringkasan?.habis} sub="tidak bisa dipesan" perhatian={(ringkasan?.habis ?? 0) > 0} />
      </section>

      <div className="saring-stok" role="group" aria-label="Tampilkan stok">
        {SARING.map(({ nilai, label }) => (
          <button key={nilai} type="button" className="saring-stok__pilihan" aria-pressed={saring === nilai} onClick={() => setSaring(nilai)}>
            {label}
            <span className="angka">
              {nilai === "semua" ? (ringkasan?.dihitung ?? "–") : nilai === "habis" ? (ringkasan?.habis ?? "–") : data ? jumlahMenipis : "–"}
            </span>
          </button>
        ))}
      </div>

      {data === null ? (
        <span className="kerangka-muat" style={{ display: "block", height: 220, borderRadius: 16 }} />
      ) : data.items.length === 0 ? (
        <Kosong judul="Belum ada menu yang dihitung stoknya">
          {bisaUbah ? "Tekan Atur menu yang dihitung untuk mulai menghitung stok" : "Dapur atau manager bisa mulai menghitung stok per ukuran menu"}
        </Kosong>
      ) : perKategori.length === 0 ? (
        <Kosong judul={saring === "habis" ? "Tidak ada yang habis" : "Tidak ada stok yang menipis"} />
      ) : (
        perKategori.map(([kategori, items]) => (
          <section key={kategori} className="kelompok-stok" aria-labelledby={`stok-${kategori}`}>
            <h2 id={`stok-${kategori}`} className="kelompok-stok__judul">
              {LABEL_KATEGORI[kategori] ?? kategori}
            </h2>
            <ul className="daftar-stok">
              {items.map((i) => (
                <li key={i.menu_variant_id} className={`kartu baris-stok baris-stok--${i.tingkat}`}>
                  <div className="baris-stok__isi">
                    <p className="baris-stok__nama">{namaUkuran(i)}</p>
                    <span className={`tingkat-stok tingkat-stok--${i.tingkat}`}>{LABEL_TINGKAT[i.tingkat]}</span>
                  </div>
                  <p className="baris-stok__angka angka">
                    <strong>{i.stok}</strong> porsi
                  </p>
                  {bisaUbah && (
                    <div className="baris-stok__aksi">
                      <button type="button" className="tautan" onClick={() => setUbahStok({ item: i, aksi: "tambah" })}>
                        <Ikon nama="tambah" ukuran={16} />
                        Tambah
                      </button>
                      <button
                        type="button"
                        className="tautan tautan--netral"
                        disabled={i.stok === 0}
                        onClick={() => setUbahStok({ item: i, aksi: "kurangi" })}
                      >
                        <Ikon nama="kurang" ukuran={16} />
                        Kurangi
                      </button>
                      <button
                        type="button"
                        className="tautan baris-stok__habiskan"
                        disabled={i.stok === 0}
                        onClick={() => setUbahStok({ item: i, aksi: "habiskan" })}
                      >
                        Habiskan
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {bukaAtur && (
        <DialogAturStok
          onBerubah={(pesan) => {
            tampilkan(pesan);
            void muat();
          }}
          onTutup={() => setBukaAtur(false)}
        />
      )}

      {ubahStok && (
        <DialogUbahStok item={ubahStok.item} aksi={ubahStok.aksi} onKirim={kirimUbah} onTutup={() => setUbahStok(null)} />
      )}
    </KerangkaStaf>
  );
}
