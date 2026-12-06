import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Ikon from "../components/Ikon";
import { AlatMenu, DaftarMenu, ItemMenu, useSaringMenu } from "../components/KatalogMenu";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import NomorTiket from "../components/NomorTiket";
import { AksiMenu, DialogKeranjang, DialogUkuran } from "../components/Pemesanan";
import { useToast } from "../context/ToastContext";
import { FOTO_SAUNG } from "../data/foto";
import { formatRupiah } from "../lib/antrean";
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
import { buatSoketPelanggan } from "../lib/socket";
import "./HalamanAntreanPelanggan.css";

// Pre-order dari waiting list (/antrean/:token/pesan): pilih menu sambil menunggu, simpan lewat
// POST /public/queue/:token/pre-order (kirim lagi = isinya diganti). Belum dimasak: pesanan dikirim ke dapur
// oleh penerima tamu atau waiters setelah tamu duduk. Data: GET /public/queue/:token + GET /public/menu,
// room menu untuk tanda "Habis". Keranjang disimpan per antrean di sessionStorage; kalau kosong, diisi dari
// pre-order yang sudah tersimpan supaya bisa diubah.

/** Isi pre-order tersimpan -> baris keranjang, dengan nama dan harga menu terbaru */
function keranjangDariPreOrder(preOrder, menu) {
  const semuaMenu = menu.kategori.flatMap((k) => k.items);
  let baris = [];
  for (const item of preOrder.items.filter((i) => !i.dibatalkan)) {
    const m = semuaMenu.find((x) => x.varian.some((v) => v.id === item.menu_variant_id));
    const v = m?.varian.find((x) => x.id === item.menu_variant_id);
    if (m && v) baris = tambahKeKeranjang(baris, { menu: m, varian: v, jumlah: item.jumlah, catatan: item.catatan ?? "" });
  }
  return baris;
}

export default function HalamanPreOrder() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { tampilkan } = useToast();
  const [antrean, setAntrean] = useState(null);
  const [menu, setMenu] = useState(null);
  const [galat, setGalat] = useState("");
  const [tidakDitemukan, setTidakDitemukan] = useState(false);
  const [keranjang, setKeranjang] = useState(() => ambilKeranjang(token));
  const [catatan, setCatatan] = useState("");
  const [bukaKeranjang, setBukaKeranjang] = useState(false);
  const [pilihUkuran, setPilihUkuran] = useState(null);
  const [kirim, setKirim] = useState({ sedang: false, galat: null, habis: new Set() });
  // Keranjang yang masih tersimpan dari kunjungan halaman ini sebelumnya dipakai apa adanya
  const keranjangSiap = useRef(keranjang.length > 0);
  const saring = useSaringMenu(menu);

  const muatAntrean = useCallback(async () => {
    try {
      const { data } = await api.get(`/public/queue/${token}`);
      setAntrean(data.data);
      setGalat("");
    } catch (error) {
      if (error.response?.status === 404) setTidakDitemukan(true);
      else setGalat(getErrorMessage(error));
    }
  }, [token]);

  const muatMenu = useCallback(async () => {
    try {
      const { data } = await api.get("/public/menu");
      setMenu(data.data);
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  // Pertama kali: antrean dan menu bersamaan, supaya pre-order yang sudah tersimpan langsung mengisi keranjang
  // (sekali saja, dan tidak menimpa keranjang yang masih ada dari kunjungan halaman ini sebelumnya)
  const muatAwal = useCallback(async () => {
    try {
      const [rAntrean, rMenu] = await Promise.all([api.get(`/public/queue/${token}`), api.get("/public/menu")]);
      const dataAntrean = rAntrean.data.data;
      setAntrean(dataAntrean);
      setMenu(rMenu.data.data);
      setGalat("");
      if (!keranjangSiap.current) {
        keranjangSiap.current = true;
        if (dataAntrean.pre_order?.status === "pre_order") {
          setKeranjang(keranjangDariPreOrder(dataAntrean.pre_order, rMenu.data.data));
          setCatatan(dataAntrean.pre_order.catatan ?? "");
        }
      }
    } catch (error) {
      if (error.response?.status === 404) setTidakDitemukan(true);
      else setGalat(getErrorMessage(error));
    }
  }, [token]);

  useEffect(() => {
    const socket = buatSoketPelanggan();
    socket.on("connect", () => {
      socket.emit("join", { tipe: "menu" });
      void muatMenu(); // kabar habis/ada lagi yang terlewat selama terputus tidak dikirim ulang
    });
    socket.on("menu:ketersediaan", (kabar) => setMenu((lama) => terapkanKetersediaan(lama, kabar)));
    socket.connect();
    const pertama = setTimeout(() => void muatAwal(), 0);
    return () => {
      clearTimeout(pertama);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [muatAwal, muatMenu]);

  useEffect(() => {
    simpanKeranjang(token, keranjang);
  }, [token, keranjang]);

  const bisaPesan = Boolean(antrean?.bisa_pre_order);
  const sudahAda = antrean?.pre_order?.status === "pre_order";
  const tampilBilah = bisaPesan && keranjang.length > 0;

  // Tombol "Tanya asisten" naik di atas bilah keranjang
  useEffect(() => {
    document.body.classList.toggle("ada-keranjang", tampilBilah);
    return () => document.body.classList.remove("ada-keranjang");
  }, [tampilBilah]);

  function tambah(pilihan) {
    setKeranjang((lama) => tambahKeKeranjang(lama, pilihan));
    setKirim((k) => ({ ...k, galat: null }));
  }

  async function simpan() {
    setKirim((k) => ({ ...k, sedang: true, galat: null }));
    try {
      await api.post(`/public/queue/${token}/pre-order`, isiPesanan(keranjang, catatan));
      simpanKeranjang(token, []);
      tampilkan(sudahAda ? "Pre-order diperbarui" : "Pre-order tersimpan");
      navigate(`/antrean/${token}`);
    } catch (error) {
      const jawaban = error.response?.data;
      const errors = Array.isArray(jawaban?.errors) ? jawaban.errors : [];
      // Baris yang habis: field "items[2]" -> baris ke-3 keranjang (urutan body = urutan keranjang)
      const habis = new Set(
        errors
          .map((e) => Number(/^items\[(\d+)\]/.exec(e.field)?.[1]))
          .filter(Number.isInteger)
          .map((i) => keranjang[i]?.menu_variant_id),
      );
      setKirim({ sedang: false, galat: { pesan: getErrorMessage(error), rincian: errors.map((e) => e.message) }, habis });
      if (error.response?.status === 409) {
        void muatMenu();
        void muatAntrean();
      }
    }
  }

  if (tidakDitemukan) {
    return (
      <KerangkaPelanggan
        label="Pre-order"
        judul="Pesan sambil menunggu"
        foto={FOTO_SAUNG}
        kembali={`/antrean/${token}`}
        kembaliRiwayat={false}
      >
        <div className="kartu pelanggan-kosong">
          <p className="pelanggan-kosong__judul">Antrean tidak ditemukan</p>
          <p className="teks-redup">Tautan mungkin salah atau antrean sudah dihapus</p>
          <Link className="tombol tombol--utama" to="/antrean">
            Daftar antrean baru
          </Link>
        </div>
      </KerangkaPelanggan>
    );
  }

  return (
    <KerangkaPelanggan
      label="Pre-order"
      judul="Pesan sambil menunggu"
      foto={FOTO_SAUNG}
      konteksAsisten={{ queue_token: token }}
      kembali={`/antrean/${token}`}
      kembaliRiwayat={false}
    >
      <section className="kartu pre-order-info" aria-live="polite">
        {antrean ? <NomorTiket nomor={antrean.nomor} /> : <span className="kerangka-muat" style={{ width: 68, height: 32 }} />}
        <div>
          <p className="pre-order-info__judul">
            {!antrean ? "Memuat antrean" : !bisaPesan ? "Pre-order sudah ditutup" : sudahAda ? "Ubah pre-order" : "Pilih menu dulu"}
          </p>
          <p className="teks-redup">
            {antrean && !bisaPesan
              ? "Antrean ini sudah tidak menunggu, jadi pre-order tidak bisa diubah lagi. Pesan langsung dari meja."
              : "Disimpan dulu, baru dikirim ke dapur setelah kamu duduk. Bisa diubah selama masih menunggu."}
          </p>
        </div>
      </section>

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      <div>
        <AlatMenu data={menu} saring={saring} />
        <DaftarMenu
          tampil={saring.tampil}
          saring={saring}
          renderItem={(m) => (
            <ItemMenu
              key={m.id}
              menu={m}
              aksi={
                bisaPesan && m.bisa_dipesan ? (
                  <AksiMenu menu={m} keranjang={keranjang} onTambah={tambah} onPilih={setPilihUkuran} onUbah={setKeranjang} />
                ) : null
              }
            />
          )}
        />
      </div>

      <p className="pre-order-kembali">
        <Link className="tautan tautan--netral" to={`/antrean/${token}`}>
          <Ikon nama="kiri" ukuran={16} />
          Kembali ke status antrean
        </Link>
      </p>

      {tampilBilah && (
        <div className="bilah-keranjang">
          <button type="button" className="tombol tombol--utama bilah-keranjang__tombol" onClick={() => setBukaKeranjang(true)}>
            <span className="bilah-keranjang__jumlah angka">{jumlahItem(keranjang)}</span>
            <span className="bilah-keranjang__teks">Lihat pre-order</span>
            <span className="angka">{formatRupiah(totalKeranjang(keranjang))}</span>
          </button>
        </div>
      )}

      {pilihUkuran && (
        <DialogUkuran
          menu={pilihUkuran}
          onTutup={() => setPilihUkuran(null)}
          onTambah={(pilihan) => {
            tambah(pilihan);
            setPilihUkuran(null);
            tampilkan(`${pilihan.menu.nama} (${pilihan.varian.nama}) masuk keranjang`);
          }}
        />
      )}

      {bukaKeranjang && (
        <DialogKeranjang
          baris={keranjang}
          catatan={catatan}
          jumlahOrang={antrean?.jumlah_orang}
          habis={kirim.habis}
          galat={kirim.galat}
          sedangKirim={kirim.sedang}
          onUbahJumlah={(kunci, n) => setKeranjang((lama) => ubahJumlah(lama, kunci, n))}
          onUbahCatatanBaris={(kunci, c) => setKeranjang((lama) => ubahCatatan(lama, kunci, c))}
          onUbahCatatan={setCatatan}
          onTambahSaran={(s) => {
            const m = menu?.kategori.flatMap((k) => k.items).find((x) => x.id === s.menu_item_id);
            const v = m?.varian.find((x) => x.id === s.menu_variant_id);
            if (m && v) tambah({ menu: m, varian: v });
          }}
          onKirim={() => void simpan()}
          onTutup={() => setBukaKeranjang(false)}
          labelKirim={sudahAda ? "Simpan perubahan" : "Simpan pre-order"}
          labelSedang="Menyimpan"
          keteranganKirim="dikirim ke dapur setelah kamu duduk"
        />
      )}
    </KerangkaPelanggan>
  );
}
