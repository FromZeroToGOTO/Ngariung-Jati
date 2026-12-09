import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Kosong } from "../components/DasborStaf";
import DialogKonfirmasi from "../components/DialogKonfirmasi";
import Ikon from "../components/Ikon";
import { AlatMenu, DaftarMenu, ItemMenu, useSaringMenu } from "../components/KatalogMenu";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { AksiMenu, DaftarPesanan, DialogHapusMenu, DialogKeranjang, DialogUkuran } from "../components/Pemesanan";
import { FormSurvei, FormUlasanMenu, TerimaKasihSurvei, TerimaKasihUlasanMenu } from "../components/Survei";
import { DialogQris, TampilanTagihan, TandaSimulasi } from "../components/Tagihan";
import { useToast } from "../context/ToastContext";
import { FOTO_SAUNG } from "../data/foto";
import { formatJamWib, formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import {
  ambilKeranjang,
  ambilQrMeja,
  isiPesanan,
  jumlahItem,
  kunciBaris,
  simpanKeranjang,
  tambahKeKeranjang,
  totalKeranjang,
  ubahCatatan,
  ubahJumlah,
} from "../lib/keranjang";
import { terapkanKetersediaan } from "../lib/menu";
import { buatSoketPelanggan } from "../lib/socket";
import { usePajakPersen } from "../lib/pajak";
import "./HalamanKunjungan.css";

// Halaman meja pelanggan (/kunjungan/:token), dibuka dari QR meja (FR-QR-01..07).
// Data: GET /public/sessions/:token + GET /public/menu. Pesan: POST /public/tables/:qr_token/orders dengan
// session_token = token halaman ini (didapat lewat PIN meja di HalamanScanMeja).
// Tagihan SIMULASI: POST/GET /public/sessions/:token/bill, bayar QRIS: POST .../payments/:id/confirm.
// Real-time: room kunjungan (status pesanan, menu batal, tagihan, kunjungan selesai, panggil pelayan) dan room menu.
// Panggil pelayan: POST /public/sessions/:token/call-waiter, hanya dari HP yang membuka meja lewat PIN (sama dengan memesan).
// "Event = kabar, REST = sumber kebenaran": setiap kabar kunjungan, data diambil ulang; ditambah cadangan 30 detik.

const AMBIL_ULANG_MS = 30_000;

// Keranjang sedang berisi pre-order yang diubah tamu (revisi 7 Des): disimpan per kunjungan di HP ini, supaya
// setelah halaman dimuat ulang keranjang tetap dikirim sebagai pre-order, bukan pesanan baru yang dobel
const kunciModePreOrder = (token) => `sumping_mode_pre_order_${token}`;
const bacaModePreOrder = (token) => {
  try {
    return sessionStorage.getItem(kunciModePreOrder(token)) === "1";
  } catch {
    return false;
  }
};
const simpanModePreOrder = (token, nyala) => {
  try {
    if (nyala) sessionStorage.setItem(kunciModePreOrder(token), "1");
    else sessionStorage.removeItem(kunciModePreOrder(token));
  } catch {
    // Penyimpanan diblokir: mode tetap berlaku sampai halaman ditutup
  }
};

function LangkahPesan() {
  return (
    <ol className="langkah">
      <li>
        <span className="langkah__no">1</span>
        <p>Pilih menu, masukkan ke keranjang</p>
      </li>
      <li>
        <span className="langkah__no">2</span>
        <p>
          Kirim ke dapur
          <small>Pesanan langsung dimasak, tanpa perlu memanggil pelayan</small>
        </p>
      </li>
      <li>
        <span className="langkah__no">3</span>
        <p>
          Pantau di tab Pesanan
          <small>Status berubah sendiri sampai makanan disajikan</small>
        </p>
      </li>
    </ol>
  );
}

/**
 * Tab Tagihan: minta tagihan (langsung sekali bayar, revisi tim 7 Des: satu orang menalangi, tanpa bagi rata atau
 * per menu), bayar dengan QRIS simulasi, lalu survei setelah lunas
 */
function PanelTagihan({ sesi, tagihan, onMinta, sedangMinta, onBayar, onKirimSurvei, onKirimUlasanMenu, ulasanMenuTerkirim }) {
  const pajakPersen = usePajakPersen();
  if (sesi === null) {
    return (
      <p className="memeriksa" role="status">
        <span className="spinner" aria-hidden="true" />
        Memuat tagihan
      </p>
    );
  }

  if (tagihan) {
    const lunas = tagihan.status === "lunas";
    return (
      <div className="panel-tagihan">
        {lunas && (
          <div className="kartu info-kunjungan info-kunjungan--lunas">
            <Ikon nama="centang" />
            <div>
              <p className="info-kunjungan__judul">Tagihan lunas</p>
              <p className="teks-redup">Terima kasih sudah makan di Warung Pengkolan Jati. Hatur nuhun!</p>
            </div>
          </div>
        )}
        {lunas && sesi.bisa_survei && <FormSurvei onKirim={onKirimSurvei} />}
        {lunas && sesi.survei_terisi && <TerimaKasihSurvei />}
        {lunas && sesi.menu_bisa_diulas?.length > 0 && <FormUlasanMenu menu={sesi.menu_bisa_diulas} onKirim={onKirimUlasanMenu} />}
        {lunas && ulasanMenuTerkirim && !sesi.menu_bisa_diulas?.length && <TerimaKasihUlasanMenu />}
        <TampilanTagihan
          tagihan={tagihan}
          rincian={tagihan.rincian}
          aksiBagian={(b) => (
            <button type="button" className="tombol tombol--utama" onClick={() => onBayar(b)}>
              <Ikon nama="qr" />
              Bayar QRIS
            </button>
          )}
          kaki={
            !lunas && (
              <div className="panel-tagihan__kaki">
                <p className="teks-redup">
                  Mau bayar tunai? Datang ke kasir dan sebutkan meja <span className="angka">{tagihan.meja.join(" + ")}</span>.
                </p>
              </div>
            )
          }
        />
      </div>
    );
  }

  if (sesi.bisa_minta_tagihan) {
    return (
      <div className="kartu minta-tagihan">
        <div className="minta-tagihan__kepala">
          <p className="info-kunjungan__judul">Semua pesanan sudah disajikan</p>
          <TandaSimulasi />
        </div>
        <p className="minta-tagihan__total">
          <span>{pajakPersen > 0 ? "Total menu" : "Total"}</span>
          <strong className="angka">{formatRupiah(sesi.total_sementara)}</strong>
        </p>
        {pajakPersen > 0 && <p className="teks-redup angka">Belum termasuk pajak {pajakPersen}%, ditambahkan di tagihan.</p>}
        <p className="teks-redup">Tagihan dibayar sekaligus, dengan QRIS dari HP ini atau tunai di kasir.</p>
        <button
          type="button"
          className="tombol tombol--utama tombol--besar tombol--penuh"
          onClick={onMinta}
          disabled={sedangMinta}
        >
          {sedangMinta && <span className="spinner" aria-hidden="true" />}
          {sedangMinta ? "Membuat tagihan" : "Minta tagihan"}
        </button>
        <p className="teks-redup minta-tagihan__catatan">Pembayaran di aplikasi ini simulasi untuk demo, tanpa uang sungguhan.</p>
      </div>
    );
  }

  const adaPesanan = sesi.pesanan.some((p) => p.status !== "dibatalkan");
  if (sesi.status !== "aktif") return <Kosong judul="Tidak ada tagihan" />;
  return adaPesanan ? (
    <Kosong judul="Tagihan bisa diminta setelah semua pesanan disajikan">Pantau statusnya di tab Pesanan</Kosong>
  ) : (
    <Kosong judul="Belum ada pesanan">Pilih menu di tab Menu, lalu kirim ke dapur</Kosong>
  );
}

/**
 * Pre-order dari waiting list yang belum dikirim ke dapur (revisi tim 7 Des): tamu melihatnya lagi di meja, lalu
 * mengirim apa adanya, mengubah / menambah lewat keranjang, atau membatalkan. HP yang belum scan QR + PIN hanya melihat.
 */
function KartuPreOrderMeja({ preOrder, bisaKirim, modeUbah, sedang, onKirim, onUbah, onBatal, onLihatKeranjang }) {
  const items = preOrder.items.filter((i) => !i.dibatalkan);
  const jumlah = items.reduce((s, i) => s + i.jumlah, 0);
  return (
    <section className="kartu pre-order-meja" aria-labelledby="judul-pre-order-meja">
      <div className="pre-order-meja__kepala">
        <Ikon nama="jam" />
        <div>
          <p id="judul-pre-order-meja" className="info-kunjungan__judul">
            Pre-order kamu saat antre
          </p>
          <p className="teks-redup angka">
            {jumlah} item · {formatRupiah(preOrder.total)} · belum dikirim ke dapur
          </p>
        </div>
      </div>
      <ul className="pre-order-meja__daftar">
        {items.map((i) => (
          <li key={i.id}>
            <span className="angka">{i.jumlah}×</span>
            <span>
              {i.nama_menu}
              {i.nama_varian && i.nama_varian !== "Reguler" && ` (${i.nama_varian})`}
              {i.catatan && <small className="teks-redup">{i.catatan}</small>}
            </span>
          </li>
        ))}
      </ul>
      {preOrder.catatan && <p className="teks-redup">Catatan: {preOrder.catatan}</p>}

      {!bisaKirim ? (
        <p className="teks-redup">Scan QR di meja lalu masukkan PIN dari pelayan untuk mengirim pre-order ini.</p>
      ) : modeUbah ? (
        <div className="pre-order-meja__aksi">
          <p className="teks-redup">Pre-order ada di keranjang. Ubah atau tambah menu, lalu kirim dari keranjang.</p>
          <button type="button" className="tombol tombol--utama" onClick={onLihatKeranjang}>
            Lihat keranjang
          </button>
        </div>
      ) : (
        <>
          <p className="teks-redup">Mau tambah atau ubah dulu? Kalau sudah pas, langsung kirim ke dapur.</p>
          <div className="pre-order-meja__aksi">
            <button type="button" className="tombol tombol--utama" onClick={onKirim} disabled={sedang !== null}>
              {sedang === "kirim" ? <span className="spinner" aria-hidden="true" /> : <Ikon nama="kirim" />}
              Kirim ke dapur
            </button>
            <button type="button" className="tombol tombol--garis" onClick={onUbah} disabled={sedang !== null}>
              <Ikon nama="pensil" />
              Ubah atau tambah
            </button>
          </div>
          <button type="button" className="tautan pre-order-meja__batal" onClick={onBatal} disabled={sedang !== null}>
            Batalkan pre-order
          </button>
        </>
      )}
    </section>
  );
}

export default function HalamanKunjungan() {
  const { token } = useParams();
  const pajakPersen = usePajakPersen();
  const { tampilkan } = useToast();
  const qrToken = ambilQrMeja(token);
  const [sesi, setSesi] = useState(null);
  const [menu, setMenu] = useState(null);
  const [galat, setGalat] = useState("");
  const [tidakDitemukan, setTidakDitemukan] = useState(false);
  const [tab, setTab] = useState("menu");
  const [keranjang, setKeranjang] = useState(() => ambilKeranjang(token));
  const [catatan, setCatatan] = useState("");
  const [bukaKeranjang, setBukaKeranjang] = useState(false);
  const [pilihUkuran, setPilihUkuran] = useState(null);
  const [kirim, setKirim] = useState({ sedang: false, galat: null, habis: new Set() });
  const [tagihan, setTagihan] = useState(null);
  const [sedangMinta, setSedangMinta] = useState(false);
  // Disimpan id-nya saja: kalau bagian itu keburu dibayar dari HP lain / kasir, dialognya tertutup sendiri
  const [idBayarQris, setIdBayarQris] = useState(null);
  const [memanggil, setMemanggil] = useState(false);
  const [hapusMenu, setHapusMenu] = useState(null); // { pesanan, item }: menu yang akan dihapus pelanggan
  const [ulasanMenuTerkirim, setUlasanMenuTerkirim] = useState(false);
  const [modePreOrder, setModePreOrder] = useState(() => bacaModePreOrder(token));
  // Salinan untuk muatSesi (dipanggil dari soket / pewaktu, jadi membaca nilai terbaru lewat ref)
  const refModePreOrder = useRef(modePreOrder);
  const [sedangPreOrder, setSedangPreOrder] = useState(null); // "kirim" | "batal" saat menunggu jawaban server
  const [konfirmasiBatalPreOrder, setKonfirmasiBatalPreOrder] = useState(false);
  const aturModePreOrder = (nyala) => {
    refModePreOrder.current = nyala;
    setModePreOrder(nyala);
    simpanModePreOrder(token, nyala);
  };
  const jedaMuat = useRef(null);
  const saring = useSaringMenu(menu);

  const muatSesi = useCallback(async () => {
    try {
      const { data } = await api.get(`/public/sessions/${token}`);
      // Tagihan diambil bersama kunjungan supaya keduanya selalu sejalan
      let tagihanBaru = null;
      if (data.data.status_tagihan !== "belum_ada") {
        tagihanBaru = await api
          .get(`/public/sessions/${token}/bill`)
          .then((r) => r.data.data)
          .catch((error) => {
            if (error.response?.status === 404) return null;
            throw error;
          });
      }
      setSesi(data.data);
      setTagihan(tagihanBaru);
      setGalat("");
      // Tamu sedang mengubah pre-order, tetapi pre-order itu sudah dikirim / dibatalkan (mis. oleh waiters atas
      // persetujuan tamu, atau dari HP lain di meja): keranjangnya dikosongkan supaya tidak terkirim dua kali
      if (refModePreOrder.current && !data.data.pre_order) {
        refModePreOrder.current = false;
        setModePreOrder(false);
        simpanModePreOrder(token, false);
        setKeranjang([]);
        setBukaKeranjang(false);
        tampilkan("Pre-order sudah diproses, keranjang dikosongkan", "info");
      }
    } catch (error) {
      if (error.response?.status === 404) setTidakDitemukan(true);
      else setGalat(getErrorMessage(error));
    }
  }, [token, tampilkan]);

  const muatMenu = useCallback(async () => {
    try {
      const { data } = await api.get("/public/menu");
      setMenu(data.data);
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  useEffect(() => {
    const muatSebentarLagi = () => {
      clearTimeout(jedaMuat.current);
      jedaMuat.current = setTimeout(() => void muatSesi(), 300);
    };
    const socket = buatSoketPelanggan();
    socket.on("connect", () => {
      socket.emit("join", { tipe: "kunjungan", token });
      socket.emit("join", { tipe: "menu" });
      void muatSesi();
      void muatMenu();
    });
    for (const nama of [
      "pesanan:status",
      "pesanan:item_batal",
      "kunjungan:selesai",
      "tagihan:berubah",
      "pelayan:dipanggil",
      "pelayan:ditangani",
      "pre_order:berubah",
    ]) {
      socket.on(nama, muatSebentarLagi);
    }
    socket.on("menu:ketersediaan", (kabar) => setMenu((lama) => terapkanKetersediaan(lama, kabar)));
    socket.connect();

    const pertama = setTimeout(() => {
      void muatSesi();
      void muatMenu();
    }, 0);
    const pewaktu = setInterval(() => void muatSesi(), AMBIL_ULANG_MS);
    const jeda = jedaMuat;
    return () => {
      clearTimeout(pertama);
      clearTimeout(jeda.current);
      clearInterval(pewaktu);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [token, muatSesi, muatMenu]);

  useEffect(() => {
    simpanKeranjang(token, keranjang);
  }, [token, keranjang]);


  const bisaPesan = Boolean(sesi?.bisa_pesan && qrToken);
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

  async function kirimPesanan() {
    setKirim((k) => ({ ...k, sedang: true, galat: null }));
    try {
      if (modePreOrder) {
        // Pre-order yang diubah / ditambah tamu di keranjang: isinya mengganti pre-order lalu dikirim ke dapur
        await api.post(`/public/sessions/${token}/pre-order/send`, isiPesanan(keranjang, catatan));
      } else {
        await api.post(`/public/tables/${encodeURIComponent(qrToken)}/orders`, {
          ...isiPesanan(keranjang, catatan),
          session_token: token,
        });
      }
      setKeranjang([]);
      setCatatan("");
      setBukaKeranjang(false);
      setKirim({ sedang: false, galat: null, habis: new Set() });
      setTab("pesanan");
      tampilkan(modePreOrder ? "Pre-order masuk ke dapur" : "Pesanan masuk ke dapur");
      aturModePreOrder(false);
      await muatSesi();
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
      setKirim({
        sedang: false,
        galat: { pesan: getErrorMessage(error), rincian: errors.map((e) => e.message) },
        habis,
      });
      if (error.response?.status === 409) {
        void muatMenu();
        void muatSesi();
      }
    }
  }

  // ----- Pre-order dari waiting list (revisi tim 7 Des): tamu yang memutuskan, dari HP setelah scan meja + PIN -----

  /** Masukkan isi pre-order ke keranjang supaya tamu bisa mengubah jumlah, menghapus, atau menambah menu */
  function ubahPreOrder() {
    const po = sesi?.pre_order;
    if (!po) return;
    const semuaMenu = menu?.kategori.flatMap((k) => k.items) ?? [];
    setKeranjang((lama) =>
      po.items
        .filter((i) => !i.dibatalkan)
        .reduce((baris, i) => {
          const m = semuaMenu.find((x) => x.varian.some((v) => v.id === i.menu_variant_id));
          const v = m?.varian.find((x) => x.id === i.menu_variant_id);
          if (m && v) return tambahKeKeranjang(baris, { menu: m, varian: v, jumlah: i.jumlah, catatan: i.catatan ?? "" });
          // Menu sudah tidak ada di daftar (mis. dinonaktifkan): tetap tampil, backend menolaknya saat dikirim
          return [
            ...baris,
            {
              kunci: kunciBaris(i.menu_variant_id, i.catatan ?? ""),
              menu_item_id: null,
              menu_variant_id: i.menu_variant_id,
              nama_menu: i.nama_menu,
              nama_varian: i.nama_varian,
              banyak_ukuran: true,
              harga: i.harga_satuan,
              jumlah: i.jumlah,
              catatan: (i.catatan ?? "").trim(),
            },
          ];
        }, lama),
    );
    if (po.catatan) setCatatan(po.catatan);
    aturModePreOrder(true);
    setKirim({ sedang: false, galat: null, habis: new Set() });
    setTab("menu");
    setBukaKeranjang(true);
  }

  /** Kirim pre-order apa adanya ke dapur */
  async function kirimPreOrderLangsung() {
    setSedangPreOrder("kirim");
    try {
      await api.post(`/public/sessions/${token}/pre-order/send`, {});
      tampilkan("Pre-order masuk ke dapur");
      setTab("pesanan");
      await muatSesi();
    } catch (error) {
      const habis = error.response?.status === 409 && Array.isArray(error.response?.data?.errors);
      tampilkan(habis ? `${getErrorMessage(error)}. Tekan "Ubah atau tambah" untuk menggantinya` : getErrorMessage(error), "galat");
      if (error.response?.status === 409) {
        void muatMenu();
        void muatSesi();
      }
    } finally {
      setSedangPreOrder(null);
    }
  }

  async function batalkanPreOrder() {
    setSedangPreOrder("batal");
    try {
      await api.post(`/public/sessions/${token}/pre-order/cancel`, {});
      tampilkan("Pre-order dibatalkan");
      if (modePreOrder) {
        setKeranjang([]);
        aturModePreOrder(false);
      }
      await muatSesi();
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      setSedangPreOrder(null);
      setKonfirmasiBatalPreOrder(false);
    }
  }

  /** Minta tagihan: langsung sekali bayar (revisi tim 7 Des), tanpa memilih cara bagi */
  async function mintaTagihan() {
    setSedangMinta(true);
    try {
      await api.post(`/public/sessions/${token}/bill`, { metode_split: "tidak_dibagi" });
      tampilkan("Tagihan dibuat. Bayar dengan QRIS di sini atau di kasir");
      await muatSesi();
    } catch (error) {
      // Mis. pesanan baru ditambahkan pelayan atau tagihan sudah dibayar: data diambil ulang
      if (error.response?.status === 409) void muatSesi();
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      setSedangMinta(false);
    }
  }

  async function konfirmasiQris(bagian) {
    try {
      await api.post(`/public/sessions/${token}/payments/${bagian.id}/confirm`);
    } catch (error) {
      if ([404, 409].includes(error.response?.status)) void muatSesi();
      throw error;
    }
    setIdBayarQris(null);
    tampilkan("Terima kasih! Kasir sedang memeriksa pembayaranmu");
    await muatSesi();
  }

  async function panggilPelayan() {
    setMemanggil(true);
    try {
      const jawaban = await api.post(`/public/sessions/${token}/call-waiter`);
      // 200 = panggilan sebelumnya (mis. dari HP lain di meja ini) masih menunggu
      tampilkan(jawaban.status === 201 ? "Pelayan dipanggil, mohon tunggu sebentar" : "Pelayan sudah dipanggil, mohon tunggu sebentar");
      await muatSesi();
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
      if (error.response?.status === 409) void muatSesi();
    } finally {
      setMemanggil(false);
    }
  }

  // Pelanggan menghapus menu yang belum dimasak (1 Des). Error (mis. dapur baru mulai memasak) tampil di dialog
  async function kirimHapusMenu(alasan) {
    const { pesanan, item } = hapusMenu;
    try {
      await api.patch(`/public/sessions/${token}/orders/${pesanan.id}/items/${item.id}/cancel`, { alasan_batal: alasan });
    } catch (error) {
      if (error.response?.status === 409) void muatSesi();
      throw error;
    }
    setHapusMenu(null);
    tampilkan(`${item.nama_menu} dihapus dari pesanan`);
    await muatSesi();
  }

  async function kirimUlasanMenu(ulasan) {
    let jawaban;
    try {
      jawaban = await api.post(`/public/sessions/${token}/menu-reviews`, { ulasan });
    } catch (error) {
      // Mis. menu yang sama sudah diulas dari HP lain di meja ini, atau lewat 24 jam
      if (error.response?.status === 409) void muatSesi();
      throw error;
    }
    setUlasanMenuTerkirim(true);
    tampilkan(jawaban.data.data.pesan);
    await muatSesi();
  }

  async function kirimSurvei(body) {
    let jawaban;
    try {
      jawaban = await api.post(`/public/sessions/${token}/survey`, body);
    } catch (error) {
      // Mis. sudah diisi dari HP lain di meja yang sama, atau lewat 24 jam
      if (error.response?.status === 409) void muatSesi();
      throw error;
    }
    tampilkan(jawaban.data.data.pesan);
    await muatSesi();
  }

  if (tidakDitemukan) {
    return (
      <KerangkaPelanggan kembali="/" kembaliRiwayat={false} label="Meja" judul="Pesan dari meja" foto={FOTO_SAUNG}>
        <div className="kartu pelanggan-kosong">
          <p className="pelanggan-kosong__judul">Kunjungan tidak ditemukan</p>
          <p className="teks-redup">Tautan mungkin salah. Scan QR di meja untuk membuka pesanan mejamu.</p>
          <Link className="tombol tombol--garis" to="/menu">
            Lihat menu
          </Link>
        </div>
      </KerangkaPelanggan>
    );
  }

  const aktif = sesi?.status === "aktif";
  const jumlahPesanan = sesi?.pesanan.filter((p) => p.status !== "dibatalkan").length ?? 0;
  const bagianQris = tagihan?.bagian.find((b) => b.id === idBayarQris && b.status === "menunggu");

  return (
    <KerangkaPelanggan kembali="/" kembaliRiwayat={false}
      label={sesi ? `Meja ${sesi.meja.join(" + ")} · ${sesi.jumlah_orang} orang` : "Meja"}
      judul="Pesan dari meja"
      foto={FOTO_SAUNG}
      samping={<LangkahPesan />}
      konteksAsisten={{ session_token: token }}
    >
      {galat && (
        <div className="pesan-error dasbor__galat" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
          <button
            type="button"
            className="tautan"
            onClick={() => {
              void muatSesi();
              void muatMenu();
            }}
          >
            Coba lagi
          </button>
        </div>
      )}

      {sesi && !aktif && (
        <div className="kartu info-kunjungan">
          <Ikon nama="centang" />
          <div>
            <p className="info-kunjungan__judul">Kunjungan sudah selesai</p>
            <p className="teks-redup">Terima kasih sudah makan di Warung Pengkolan Jati. Hatur nuhun!</p>
          </div>
        </div>
      )}
      {aktif && sesi.status_tagihan !== "belum_ada" && tab === "menu" && (
        <div className="kartu info-kunjungan">
          <Ikon nama="info" />
          <p>
            {sesi.bisa_pesan
              ? "Tagihan sudah dibuat. Kalau menambah pesanan, tagihan itu dibatalkan dan bisa diminta lagi setelah semua pesanan disajikan."
              : sesi.status_tagihan === "lunas"
                ? "Tagihan sudah lunas, jadi pesanan baru tidak bisa ditambahkan lagi."
                : "Sebagian tagihan sudah dibayar, jadi pesanan baru tidak bisa ditambahkan lagi. Hubungi kasir bila perlu."}
          </p>
        </div>
      )}
      {aktif && sesi.bisa_pesan && !qrToken && (
        <div className="kartu info-kunjungan">
          <Ikon nama="qr" />
          <p>Untuk memesan dari HP ini, scan QR di meja lalu masukkan PIN dari pelayan.</p>
        </div>
      )}

      {(sesi?.bisa_survei || sesi?.menu_bisa_diulas?.length > 0) && tab !== "tagihan" && (
        <div className="kartu info-kunjungan ajak-survei">
          <Ikon nama="bintang" />
          <div>
            <p className="info-kunjungan__judul">{sesi.bisa_survei ? "Bagaimana kunjunganmu?" : "Gimana menunya?"}</p>
            <p className="teks-redup">
              {sesi.bisa_survei ? "Beri penilaian singkat, tidak sampai satu menit." : "Beri bintang untuk menu yang kamu pesan."}
            </p>
          </div>
          <button type="button" className="tombol tombol--garis" onClick={() => setTab("tagihan")}>
            Beri penilaian
          </button>
        </div>
      )}

      {aktif && (qrToken || sesi.panggil_pelayan) && (
        <div className={"kartu panggil-pelayan" + (sesi.panggil_pelayan ? " panggil-pelayan--menunggu" : "")} aria-live="polite">
          <Ikon nama="lonceng" />
          <p className="panggil-pelayan__teks">
            {sesi.panggil_pelayan ? (
              <>
                <strong>Pelayan sudah dipanggil</strong>
                <span className="teks-redup">Sejak {formatJamWib(sesi.panggil_pelayan)}, mohon tunggu sebentar</span>
              </>
            ) : (
              <>
                <strong>Butuh bantuan?</strong>
                <span className="teks-redup">Pelayan akan datang ke meja ini</span>
              </>
            )}
          </p>
          {!sesi.panggil_pelayan && (
            <button type="button" className="tombol tombol--garis" disabled={memanggil} onClick={() => void panggilPelayan()}>
              {memanggil && <span className="spinner" aria-hidden="true" />}
              Panggil pelayan
            </button>
          )}
        </div>
      )}

      {aktif && sesi.pre_order && (
        <KartuPreOrderMeja
          preOrder={sesi.pre_order}
          bisaKirim={bisaPesan}
          modeUbah={modePreOrder}
          sedang={sedangPreOrder}
          onKirim={() => void kirimPreOrderLangsung()}
          onUbah={ubahPreOrder}
          onBatal={() => setKonfirmasiBatalPreOrder(true)}
          onLihatKeranjang={() => setBukaKeranjang(true)}
        />
      )}

      <div className="tab-kunjungan" role="tablist" aria-label="Menu, pesanan, dan tagihan">
        <button type="button" role="tab" aria-selected={tab === "menu"} onClick={() => setTab("menu")}>
          Menu
        </button>
        <button type="button" role="tab" aria-selected={tab === "pesanan"} onClick={() => setTab("pesanan")}>
          Pesanan
          {jumlahPesanan > 0 && <span className="tab-kunjungan__hitung angka">{jumlahPesanan}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === "tagihan"} onClick={() => setTab("tagihan")}>
          Tagihan
          {tagihan?.status === "belum_lunas" && <span className="tab-kunjungan__titik" title="Belum lunas" />}
        </button>
      </div>

      {tab === "tagihan" ? (
        <div role="tabpanel" aria-label="Tagihan">
          <PanelTagihan
            sesi={sesi}
            tagihan={tagihan}
            onMinta={() => void mintaTagihan()}
            sedangMinta={sedangMinta}
            onBayar={(b) => setIdBayarQris(b.id)}
            onKirimSurvei={kirimSurvei}
            onKirimUlasanMenu={kirimUlasanMenu}
            ulasanMenuTerkirim={ulasanMenuTerkirim}
          />
        </div>
      ) : tab === "menu" ? (
        <div role="tabpanel" aria-label="Menu">
          <AlatMenu data={menu} saring={saring} />
          <DaftarMenu
            tampil={saring.tampil}
            saring={saring}
            renderItem={(m) => (
              <ItemMenu
                key={m.id}
                menu={m}
                aksi={bisaPesan && m.bisa_dipesan ? <AksiMenu menu={m} keranjang={keranjang} onTambah={tambah} onPilih={setPilihUkuran} onUbah={setKeranjang} /> : null}
              />
            )}
          />
        </div>
      ) : (
        <div role="tabpanel" aria-label="Pesanan">
          {sesi === null ? (
            <p className="memeriksa" role="status">
              <span className="spinner" aria-hidden="true" />
              Memuat pesanan
            </p>
          ) : (
            <>
              <DaftarPesanan
                pesanan={sesi.pesanan}
                onHapusItem={bisaPesan ? (pesanan, item) => setHapusMenu({ pesanan, item }) : undefined}
                onPanggilPelayan={bisaPesan ? () => void panggilPelayan() : undefined}
                sudahDipanggil={Boolean(sesi.panggil_pelayan)}
                memanggil={memanggil}
              />
              {sesi.total_sementara > 0 && (
                <div className="kartu total-kunjungan">
                  <p>
                    <span>{sesi.status_tagihan === "belum_ada" ? "Total sementara" : pajakPersen > 0 ? "Total menu" : "Total"}</span>
                    <strong className="angka">{formatRupiah(sesi.total_sementara)}</strong>
                  </p>
                  <small className="teks-redup">
                    {pajakPersen > 0 && sesi.status_tagihan === "belum_ada" && `Belum termasuk pajak ${pajakPersen}%. `}
                    {sesi.status_tagihan !== "belum_ada"
                      ? "Tagihan sudah dibuat."
                      : sesi.bisa_minta_tagihan
                        ? "Semua pesanan sudah disajikan."
                        : "Menu yang dibatalkan tidak dihitung."}
                  </small>
                  {(sesi.bisa_minta_tagihan || sesi.status_tagihan !== "belum_ada") && (
                    <button type="button" className="tombol tombol--garis total-kunjungan__tombol" onClick={() => setTab("tagihan")}>
                      {sesi.status_tagihan === "belum_ada" ? "Minta tagihan" : "Lihat tagihan"}
                      <Ikon nama="kanan" />
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tampilBilah && (
        <div className="bilah-keranjang">
          <button type="button" className="tombol tombol--utama bilah-keranjang__tombol" onClick={() => setBukaKeranjang(true)}>
            <span className="bilah-keranjang__jumlah angka">{jumlahItem(keranjang)}</span>
            <span className="bilah-keranjang__teks">Lihat keranjang</span>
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
          jumlahOrang={sesi?.jumlah_orang}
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
          onKirim={() => void kirimPesanan()}
          onTutup={() => setBukaKeranjang(false)}
          {...(modePreOrder && {
            labelKirim: "Kirim pre-order ke dapur",
            keteranganKirim: "pre-order dan tambahannya dikirim bersama",
          })}
        />
      )}

      {konfirmasiBatalPreOrder && (
        <DialogKonfirmasi
          judul="Batalkan pre-order?"
          pesan="Menu yang kamu pesan saat antre tidak akan dikirim ke dapur. Kamu tetap bisa memesan menu lain dari tab Menu."
          labelSetuju="Batalkan pre-order"
          bahaya
          onSetuju={batalkanPreOrder}
          onTutup={() => setKonfirmasiBatalPreOrder(false)}
        />
      )}

      {bagianQris && (
        <DialogQris tagihan={tagihan} bagian={bagianQris} onKonfirmasi={() => konfirmasiQris(bagianQris)} onTutup={() => setIdBayarQris(null)} />
      )}

      {hapusMenu && <DialogHapusMenu item={hapusMenu.item} onKirim={kirimHapusMenu} onTutup={() => setHapusMenu(null)} />}
    </KerangkaPelanggan>
  );
}
