import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Ikon from "../components/Ikon";
import { AlatMenu, DaftarMenu, ItemMenu, useSaringMenu } from "../components/KatalogMenu";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { DaftarPesanan, DialogKeranjang, DialogUkuran, LangkahJumlah } from "../components/Pemesanan";
import { useToast } from "../context/ToastContext";
import { FOTO_SAUNG } from "../data/foto";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import {
  ambilKeranjang,
  ambilQrMeja,
  isiPesanan,
  jumlahItem,
  jumlahMenuDiKeranjang,
  kunciBaris,
  simpanKeranjang,
  tambahKeKeranjang,
  totalKeranjang,
  ubahCatatan,
  ubahJumlah,
} from "../lib/keranjang";
import { terapkanKetersediaan } from "../lib/menu";
import { buatSoketPelanggan } from "../lib/socket";
import "./HalamanKunjungan.css";

// Halaman meja pelanggan (/kunjungan/:token), dibuka dari QR meja (FR-QR-01..07).
// Data: GET /public/sessions/:token + GET /public/menu. Pesan: POST /public/tables/:qr_token/orders.
// Real-time: room kunjungan (status pesanan, menu batal, kunjungan selesai) dan room menu (habis / ada lagi).
// "Event = kabar, REST = sumber kebenaran": setiap kabar kunjungan, data diambil ulang; ditambah cadangan 30 detik.

const AMBIL_ULANG_MS = 30_000;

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

export default function HalamanKunjungan() {
  const { token } = useParams();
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
  const jedaMuat = useRef(null);
  const saring = useSaringMenu(menu);

  const muatSesi = useCallback(async () => {
    try {
      const { data } = await api.get(`/public/sessions/${token}`);
      setSesi(data.data);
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
    for (const nama of ["pesanan:status", "pesanan:item_batal", "kunjungan:selesai", "tagihan:berubah"]) {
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
      await api.post(`/public/tables/${encodeURIComponent(qrToken)}/orders`, isiPesanan(keranjang, catatan));
      setKeranjang([]);
      setCatatan("");
      setBukaKeranjang(false);
      setKirim({ sedang: false, galat: null, habis: new Set() });
      setTab("pesanan");
      tampilkan("Pesanan masuk ke dapur");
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

  if (tidakDitemukan) {
    return (
      <KerangkaPelanggan label="Meja" judul="Pesan dari meja" foto={FOTO_SAUNG}>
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

  return (
    <KerangkaPelanggan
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
      {aktif && sesi.status_tagihan !== "belum_ada" && (
        <div className="kartu info-kunjungan">
          <Ikon nama="info" />
          <p>Tagihan sudah dibuat, jadi pesanan baru tidak bisa ditambahkan lagi.</p>
        </div>
      )}
      {aktif && sesi.status_tagihan === "belum_ada" && !qrToken && (
        <div className="kartu info-kunjungan">
          <Ikon nama="qr" />
          <p>Untuk memesan dari HP ini, scan QR yang tertempel di meja.</p>
        </div>
      )}

      <div className="tab-kunjungan" role="tablist" aria-label="Menu dan pesanan">
        <button type="button" role="tab" aria-selected={tab === "menu"} onClick={() => setTab("menu")}>
          Menu
        </button>
        <button type="button" role="tab" aria-selected={tab === "pesanan"} onClick={() => setTab("pesanan")}>
          Pesanan
          {jumlahPesanan > 0 && <span className="tab-kunjungan__hitung angka">{jumlahPesanan}</span>}
        </button>
      </div>

      {tab === "menu" ? (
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
              <DaftarPesanan pesanan={sesi.pesanan} />
              {sesi.total_sementara > 0 && (
                <div className="kartu total-kunjungan">
                  <p>
                    <span>Total sementara</span>
                    <strong className="angka">{formatRupiah(sesi.total_sementara)}</strong>
                  </p>
                  <small className="teks-redup">
                    {sesi.bisa_minta_tagihan
                      ? "Semua pesanan sudah disajikan. Minta tagihan ke pelayan atau bayar di kasir."
                      : "Menu yang dibatalkan tidak dihitung."}
                  </small>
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
        />
      )}
    </KerangkaPelanggan>
  );
}

/** Tombol di baris menu: Tambah / pengatur jumlah (satu ukuran) atau Pilih ukuran (beberapa ukuran) */
function AksiMenu({ menu, keranjang, onTambah, onPilih, onUbah }) {
  if (menu.varian.length > 1) {
    const diKeranjang = jumlahMenuDiKeranjang(keranjang, menu.id);
    return (
      <button type="button" className="tombol tombol-tambah" onClick={() => onPilih(menu)}>
        {diKeranjang > 0 ? <span className="angka">{diKeranjang} · Tambah</span> : "Pilih ukuran"}
      </button>
    );
  }
  const varian = menu.varian[0];
  const kunci = kunciBaris(varian.id, "");
  const baris = keranjang.find((b) => b.kunci === kunci);
  if (!baris) {
    return (
      <button type="button" className="tombol tombol-tambah" onClick={() => onTambah({ menu, varian })} aria-label={`Tambah ${menu.nama}`}>
        <Ikon nama="tambah" ukuran={16} />
        Tambah
      </button>
    );
  }
  return <LangkahJumlah jumlah={baris.jumlah} label={menu.nama} kecil onUbah={(n) => onUbah((lama) => ubahJumlah(lama, kunci, n))} />;
}
