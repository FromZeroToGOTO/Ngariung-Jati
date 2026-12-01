import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Kosong } from "../components/DasborStaf";
import DialogBatalPesanan, { namaMenuPesanan } from "../components/DialogBatalPesanan";
import Ikon from "../components/Ikon";
import { AlatMenu, DaftarMenu, ItemMenu, useSaringMenu } from "../components/KatalogMenu";
import KerangkaStaf from "../components/KerangkaStaf";
import { AksiMenu, DialogKeranjang, DialogUkuran } from "../components/Pemesanan";
import { useToast } from "../context/ToastContext";
import { formatJamWib, formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import {
  ambilKeranjang,
  isiPesanan,
  jumlahItem,
  simpanKeranjang,
  tambahKeKeranjang,
  totalKeranjang,
  ubahCatatan,
  ubahJumlah,
} from "../lib/keranjang";
import { terapkanKetersediaan } from "../lib/menu";
import { keteranganBatal } from "../lib/tagihan";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanWaiters.css";
import "./HalamanCatatPesanan.css";

// Waiters mencatat pesanan untuk tamu yang perlu dibantu (FR-ORD-01..02): POST /orders.
// Menu dan keranjang sama dengan QR meja (termasuk saran "sering dipesan bersama"), ditambah daftar
// pesanan meja ini: hapus menu (sampai disajikan, selama tagihan belum dibayar; 1 Des), tandai disajikan yang sudah siap.

const LABEL_STATUS = {
  diterima: "Diterima",
  dimasak: "Dimasak",
  siap_saji: "Siap diantar",
  disajikan: "Disajikan",
  dibatalkan: "Dibatalkan",
};

export default function HalamanCatatPesanan() {
  const { id } = useParams();
  const idKunjungan = Number(id);
  const kunciKeranjang = `waiters_${idKunjungan}`;
  const { tampilkan } = useToast();
  const [kunjungan, setKunjungan] = useState(undefined); // undefined = memuat, null = sudah selesai
  const [menu, setMenu] = useState(null);
  const [pesanan, setPesanan] = useState(null);
  const [galat, setGalat] = useState("");
  const [tab, setTab] = useState("menu");
  const [keranjang, setKeranjang] = useState(() => ambilKeranjang(kunciKeranjang));
  const [catatan, setCatatan] = useState("");
  const [bukaKeranjang, setBukaKeranjang] = useState(false);
  const [pilihUkuran, setPilihUkuran] = useState(null);
  const [kirim, setKirim] = useState({ sedang: false, galat: null, habis: new Set() });
  const [batal, setBatal] = useState(null); // { pesanan, item? }
  const [sedang, setSedang] = useState(null);
  const saring = useSaringMenu(menu);

  const muatPesanan = useCallback(async () => {
    try {
      const [rKunjungan, rPesanan] = await Promise.all([
        api.get("/sessions/active"),
        api.get("/orders", { params: { dining_session_id: idKunjungan, limit: 100 } }),
      ]);
      setKunjungan(rKunjungan.data.data.items.find((k) => k.id === idKunjungan) ?? null);
      setPesanan(rPesanan.data.data.items);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, [idKunjungan]);

  const muatMenu = useCallback(async () => {
    try {
      const { data } = await api.get("/menu");
      setMenu(data.data);
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  const muatSebentarLagi = useMuatOtomatis(muatPesanan);
  useSoketStaf(
    {
      "menu:ketersediaan": (kabar) => setMenu((lama) => terapkanKetersediaan(lama, kabar)),
      "pesanan:status": muatSebentarLagi,
      "pesanan:item_batal": muatSebentarLagi,
      "pesanan:baru": muatSebentarLagi,
      "kunjungan:selesai": muatSebentarLagi,
    },
    () => {
      void muatPesanan();
      void muatMenu();
    },
  );

  useEffect(() => {
    const pertama = setTimeout(() => void muatMenu(), 0);
    return () => clearTimeout(pertama);
  }, [muatMenu]);

  useEffect(() => {
    simpanKeranjang(kunciKeranjang, keranjang);
  }, [kunciKeranjang, keranjang]);

  // Tagihan yang belum dibayar tidak menghalangi: pesanan tambahan membuka ulang tagihannya (kontrak API bagian H)
  const bisaPesan = Boolean(kunjungan?.bisa_pesan);
  const tampilBilah = bisaPesan && keranjang.length > 0;
  useEffect(() => {
    document.body.classList.toggle("ada-keranjang", tampilBilah);
    return () => document.body.classList.remove("ada-keranjang");
  }, [tampilBilah]);

  async function kirimPesanan() {
    setKirim((k) => ({ ...k, sedang: true, galat: null }));
    try {
      await api.post("/orders", { dining_session_id: idKunjungan, ...isiPesanan(keranjang, catatan) });
      setKeranjang([]);
      setCatatan("");
      setBukaKeranjang(false);
      setKirim({ sedang: false, galat: null, habis: new Set() });
      setTab("pesanan");
      tampilkan("Pesanan masuk ke dapur");
      await muatPesanan();
    } catch (error) {
      const errors = Array.isArray(error.response?.data?.errors) ? error.response.data.errors : [];
      const habis = new Set(
        errors
          .map((e) => Number(/^items\[(\d+)\]/.exec(e.field)?.[1]))
          .filter(Number.isInteger)
          .map((i) => keranjang[i]?.menu_variant_id),
      );
      setKirim({ sedang: false, galat: { pesan: getErrorMessage(error), rincian: errors.map((e) => e.message) }, habis });
      if (error.response?.status === 409) void muatMenu();
    }
  }

  async function sajikan(p) {
    setSedang(p.id);
    try {
      await api.patch(`/orders/${p.id}/status`, { status: "disajikan" });
      tampilkan("Pesanan sudah disajikan");
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      await muatPesanan();
      setSedang(null);
    }
  }

  async function kirimBatal(alasan, kembalikanStok) {
    const { pesanan: p, item } = batal;
    await api.patch(item ? `/orders/${p.id}/items/${item.id}/cancel` : `/orders/${p.id}/cancel`, {
      alasan_batal: alasan,
      kembalikan_stok: kembalikanStok,
    });
    tampilkan(item ? `${namaMenuPesanan(item)} dibatalkan` : "Pesanan dibatalkan");
    setBatal(null);
    await muatPesanan();
  }

  const namaMeja = kunjungan?.meja.map((m) => m.nomor).join(" + ") ?? "";
  // Sama dengan backend: menu boleh dihapus sampai disajikan, selama tagihan belum lunas atau sebagian dibayar
  // (bisa_pesan bernilai false tepat pada keadaan itu)
  const bisaHapus = (p) => bisaPesan && p.status !== "dibatalkan";
  const jumlahPesanan = pesanan?.filter((p) => p.status !== "dibatalkan").length ?? 0;
  const totalMeja = pesanan?.reduce((s, p) => s + p.total, 0) ?? 0;

  if (kunjungan === null) {
    return (
      <KerangkaStaf judul="Kunjungan selesai">
        <Kosong judul="Kunjungan ini sudah selesai atau tidak ditemukan">
          <Link className="tautan" to="/waiters">
            Kembali ke daftar meja
          </Link>
        </Kosong>
      </KerangkaStaf>
    );
  }

  return (
    <KerangkaStaf
      judul={kunjungan ? `Meja ${namaMeja}` : "Catat pesanan"}
      keterangan={kunjungan && <span className="angka">{`${kunjungan.jumlah_orang} orang · duduk ${formatJamWib(kunjungan.waktu_duduk)}`}</span>}
      aksi={
        <Link className="tombol tombol--garis" to="/waiters">
          Kembali
        </Link>
      }
    >
      {galat && (
        <div className="pesan-error dasbor__galat" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </div>
      )}
      {kunjungan && kunjungan.status_tagihan !== "belum_ada" && (
        <p className="catatan-tagihan">
          <Ikon nama="info" />
          {bisaPesan
            ? "Tagihan meja ini sudah dibuat tetapi belum dibayar. Pesanan tambahan membatalkan tagihan itu; tamu meminta tagihan lagi setelah semua pesanan disajikan."
            : kunjungan.status_tagihan === "lunas"
              ? "Tagihan meja ini sudah lunas, pesanan baru tidak bisa ditambahkan."
              : "Sebagian tagihan meja ini sudah dibayar, pesanan baru tidak bisa ditambahkan."}
        </p>
      )}

      <div className="tab-waiters" role="tablist" aria-label="Menu dan pesanan meja">
        <button type="button" role="tab" aria-selected={tab === "menu"} onClick={() => setTab("menu")}>
          Menu
        </button>
        <button type="button" role="tab" aria-selected={tab === "pesanan"} onClick={() => setTab("pesanan")}>
          Pesanan meja
          {jumlahPesanan > 0 && <span className="tab-waiters__hitung angka">{jumlahPesanan}</span>}
        </button>
      </div>

      {tab === "menu" ? (
        <div role="tabpanel" aria-label="Menu">
          <AlatMenu data={menu} saring={saring} lengket={false} />
          <DaftarMenu
            tampil={saring.tampil}
            saring={saring}
            renderItem={(m) => (
              <ItemMenu
                key={m.id}
                menu={m}
                aksi={
                  bisaPesan && m.bisa_dipesan ? (
                    <AksiMenu menu={m} keranjang={keranjang} onTambah={(x) => setKeranjang((k) => tambahKeKeranjang(k, x))} onPilih={setPilihUkuran} onUbah={setKeranjang} />
                  ) : null
                }
              />
            )}
          />
        </div>
      ) : (
        <div role="tabpanel" aria-label="Pesanan meja" className="pesanan-meja">
          {pesanan === null ? (
            <span className="kerangka-muat" style={{ display: "block", height: 140, borderRadius: 16 }} />
          ) : pesanan.length === 0 ? (
            <Kosong judul="Meja ini belum memesan" />
          ) : (
            pesanan.map((p) => (
              <article key={p.id} className={"kartu pesanan-staf" + (p.status === "dibatalkan" ? " pesanan-staf--batal" : "")}>
                <header className="pesanan-staf__kepala">
                  <p>
                    <strong className="angka">#{p.id}</strong>
                    <span className="teks-redup angka"> · {formatJamWib(p.waktu_masuk_dapur ?? p.waktu_siap)}</span>
                    <span className="teks-redup"> · {p.sumber === "qr_meja" ? "QR meja" : p.dicatat_oleh ?? "Waiters"}</span>
                  </p>
                  <span className={`tag tag--status-${p.status}`}>{LABEL_STATUS[p.status] ?? p.status}</span>
                </header>
                <ul className="pesanan-staf__items">
                  {p.items.map((i) => (
                    <li key={i.id} className={i.dibatalkan ? "pesanan-staf__item--batal" : undefined}>
                      <span className="angka">{i.jumlah}×</span>
                      <span>
                        <span className="pesanan-staf__nama">{namaMenuPesanan(i)}</span>
                        {i.catatan && <small>{i.catatan}</small>}
                        {i.dibatalkan && <small className="pesanan-staf__alasan">{keteranganBatal(i.dibatalkan_peran, i.alasan_batal)}</small>}
                      </span>
                      <span className="angka">{formatRupiah(i.subtotal)}</span>
                      {bisaHapus(p) && !i.dibatalkan ? (
                        <button
                          type="button"
                          className="tombol tombol--hantu tombol--ikon"
                          onClick={() => setBatal({ pesanan: p, item: i })}
                          aria-label={`Batalkan ${namaMenuPesanan(i)}`}
                        >
                          <Ikon nama="silang" ukuran={16} />
                        </button>
                      ) : (
                        <span aria-hidden="true" />
                      )}
                    </li>
                  ))}
                </ul>
                {p.status === "dibatalkan" && <p className="teks-redup">{keteranganBatal(p.dibatalkan_peran, p.alasan_batal)}</p>}
                <footer className="pesanan-staf__kaki">
                  <span className="angka">{formatRupiah(p.total)}</span>
                  {bisaHapus(p) && (
                    <button type="button" className="tautan tautan--netral" onClick={() => setBatal({ pesanan: p })}>
                      Batalkan pesanan
                    </button>
                  )}
                  {p.status === "siap_saji" && (
                    <button type="button" className="tombol tombol--utama" onClick={() => void sajikan(p)} disabled={sedang === p.id}>
                      {sedang === p.id && <span className="spinner" aria-hidden="true" />}
                      Sudah disajikan
                    </button>
                  )}
                </footer>
              </article>
            ))
          )}
          {totalMeja > 0 && (
            <p className="pesanan-meja__total">
              <span>Total meja</span>
              <strong className="angka">{formatRupiah(totalMeja)}</strong>
            </p>
          )}
        </div>
      )}

      {tampilBilah && (
        <div className="bilah-keranjang">
          <button type="button" className="tombol tombol--utama bilah-keranjang__tombol" onClick={() => setBukaKeranjang(true)}>
            <span className="bilah-keranjang__jumlah angka">{jumlahItem(keranjang)}</span>
            <span className="bilah-keranjang__teks">Lihat pesanan</span>
            <span className="angka">{formatRupiah(totalKeranjang(keranjang))}</span>
          </button>
        </div>
      )}

      {pilihUkuran && (
        <DialogUkuran
          menu={pilihUkuran}
          onTutup={() => setPilihUkuran(null)}
          onTambah={(x) => {
            setKeranjang((k) => tambahKeKeranjang(k, x));
            setPilihUkuran(null);
          }}
        />
      )}

      {bukaKeranjang && (
        <DialogKeranjang
          baris={keranjang}
          catatan={catatan}
          jumlahOrang={kunjungan?.jumlah_orang}
          habis={kirim.habis}
          galat={kirim.galat}
          sedangKirim={kirim.sedang}
          onUbahJumlah={(kunci, n) => setKeranjang((lama) => ubahJumlah(lama, kunci, n))}
          onUbahCatatanBaris={(kunci, c) => setKeranjang((lama) => ubahCatatan(lama, kunci, c))}
          onUbahCatatan={setCatatan}
          onTambahSaran={(s) => {
            const m = menu?.kategori.flatMap((k) => k.items).find((x) => x.id === s.menu_item_id);
            const v = m?.varian.find((x) => x.id === s.menu_variant_id);
            if (m && v) setKeranjang((k) => tambahKeKeranjang(k, { menu: m, varian: v }));
          }}
          onKirim={() => void kirimPesanan()}
          onTutup={() => setBukaKeranjang(false)}
        />
      )}

      {batal && (
        <DialogBatalPesanan meja={batal.pesanan.meja} item={batal.item} onTutup={() => setBatal(null)} onKirim={kirimBatal} />
      )}
    </KerangkaStaf>
  );
}
