import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, getErrorMessage } from "../lib/api";
import { buatSoketPelanggan } from "../lib/socket";
import { formatJamWib, formatRupiah, hapusTokenAntrean } from "../lib/antrean";
import { MENU_FAVORIT } from "../data/menuFavorit";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import "./HalamanAntreanPelanggan.css";

// Halaman status antrean pelanggan: GET /public/queue/:token + real-time (event antrean:status).
// Kontrak: "Event = kabar, REST = sumber kebenaran" → setiap (kembali) tersambung, data diambil ulang.

const AMBIL_ULANG_MS = 30_000; // cadangan kalau sambungan real-time putus
const STATUS_SELESAI = new Set(["duduk", "hadir_sebagian", "dilewati", "batal"]);

export default function HalamanStatusAntrean() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [tidakDitemukan, setTidakDitemukan] = useState(false);
  const [tersambung, setTersambung] = useState(false);
  const [konfirmasiBatal, setKonfirmasiBatal] = useState(false);
  const [sedangBatal, setSedangBatal] = useState(false);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get(`/public/queue/${token}`);
      setData(res.data);
      setGalat("");
      if (STATUS_SELESAI.has(res.data.status)) hapusTokenAntrean();
    } catch (error) {
      if (error.response?.status === 404) setTidakDitemukan(true);
      else setGalat(getErrorMessage(error));
    }
  }, [token]);

  useEffect(() => {
    const socket = buatSoketPelanggan();

    const saatTersambung = () => {
      socket.emit("join", { tipe: "antrean", token }, (jawab) => setTersambung(Boolean(jawab?.ok)));
      void muat(); // kabar yang terlewat selama terputus tidak dikirim ulang
    };
    const saatTerputus = () => setTersambung(false);
    // Isi event sama bentuknya dengan bagian jawaban REST, jadi cukup digabung
    const saatStatusBerubah = (isi) => setData((lama) => (lama ? { ...lama, ...isi } : lama));
    const saatTerlihat = () => {
      if (document.visibilityState === "visible") void muat();
    };

    // Ambil pertama kali segera (tidak menunggu socket tersambung), lalu tiap 30 detik sebagai cadangan
    const pertama = setTimeout(() => void muat(), 0);
    const pewaktu = setInterval(() => void muat(), AMBIL_ULANG_MS);
    socket.on("connect", saatTersambung);
    socket.on("disconnect", saatTerputus);
    socket.on("connect_error", saatTerputus);
    socket.on("antrean:status", saatStatusBerubah);
    socket.connect();
    document.addEventListener("visibilitychange", saatTerlihat);

    return () => {
      clearTimeout(pertama);
      socket.removeAllListeners();
      socket.disconnect();
      document.removeEventListener("visibilitychange", saatTerlihat);
      clearInterval(pewaktu);
    };
  }, [token, muat]);

  async function batalkan() {
    setSedangBatal(true);
    try {
      await api.patch(`/public/queue/${token}/cancel`);
      hapusTokenAntrean();
      await muat();
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setSedangBatal(false);
      setKonfirmasiBatal(false);
    }
  }

  if (tidakDitemukan) {
    return (
      <KerangkaPelanggan judul="Status antrean">
        <div className="kartu antrean-p__tengah">
          <p className="antrean-p__besar">Antrean tidak ditemukan</p>
          <p className="teks-redup">Tautan mungkin salah atau antrean sudah dihapus.</p>
          <Link className="tombol tombol--utama" to="/antrean">
            Daftar antrean baru
          </Link>
        </div>
      </KerangkaPelanggan>
    );
  }

  if (!data) {
    return (
      <KerangkaPelanggan judul="Status antrean">
        <div className="kartu antrean-p__tengah">
          {galat ? <p className="pesan-error">{galat}</p> : <p className="teks-redup">Memuat status antrean...</p>}
        </div>
      </KerangkaPelanggan>
    );
  }

  const bisaBatal = ["menunggu", "dipanggil"].includes(data.status);

  return (
    <KerangkaPelanggan judul="Status antrean" judulTab={`Status antrean ${data.nomor}`}>
      {/* Karcis antrean: nomor di atas, keadaan antrean di bawah garis sobekan */}
      <section className={`karcis antrean-p__tiket antrean-p__tiket--${data.status}`}>
        <div className="antrean-p__tiket-atas">
          <div>
            <p className="karcis__label">Nomor antrean</p>
            <p className="antrean-p__nomor nomor-antrean">{data.nomor}</p>
            <p className="antrean-p__siapa">
              {data.nama} · {data.jumlah_orang} orang
            </p>
          </div>
          <p className={`antrean-p__langsung${tersambung ? " antrean-p__langsung--aktif" : ""}`}>
            <span aria-hidden="true" />
            {tersambung ? "Diperbarui otomatis" : "Menyambungkan..."}
          </p>
        </div>
        <div className="karcis__sobek" aria-hidden="true" />
        <IsiStatus data={data} />
      </section>

      {galat && (
        <p className="pesan-error" role="alert">
          {galat}
        </p>
      )}

      {data.status === "menunggu" && <MenuFavorit />}

      <div className="kartu antrean-p__aksi">
        {bisaBatal &&
          (konfirmasiBatal ? (
            <>
              <p>Yakin batal antre? Nomor {data.nomor} akan dilepas.</p>
              <div className="antrean-p__baris-tombol">
                <button type="button" className="tombol tombol--utama" onClick={batalkan} disabled={sedangBatal}>
                  {sedangBatal ? "Membatalkan..." : "Ya, batalkan"}
                </button>
                <button type="button" className="tombol tombol--lembut" onClick={() => setKonfirmasiBatal(false)}>
                  Tidak
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="tombol tombol--lembut" onClick={() => setKonfirmasiBatal(true)}>
              Batal antre
            </button>
          ))}
        {data.link_wa_outlet && (
          <a className="tombol tombol--garis" href={data.link_wa_outlet} target="_blank" rel="noreferrer">
            Hubungi restoran (WhatsApp)
          </a>
        )}
      </div>
    </KerangkaPelanggan>
  );
}

function IsiStatus({ data }) {
  switch (data.status) {
    case "menunggu":
      return (
        <dl className="antrean-p__rincian">
          <div>
            <dt>Posisi kamu</dt>
            <dd>{data.posisi ?? "–"}</dd>
          </div>
          <div>
            <dt>Grup di depan</dt>
            <dd>{data.antrean_di_depan ?? "–"}</dd>
          </div>
          {data.estimasi_min !== null && data.estimasi_max !== null && (
            <div>
              <dt>Perkiraan menunggu</dt>
              <dd>{data.estimasi_max === 0 ? "sebentar lagi" : `${data.estimasi_min}–${data.estimasi_max} menit`}</dd>
            </div>
          )}
        </dl>
      );
    case "dipanggil":
      return (
        <div className="antrean-p__isi antrean-p__isi--sorot">
          <p className="antrean-p__besar">Giliran kamu!</p>
          <p>
            Silakan datang ke penerima tamu
            {data.batas_datang ? (
              <>
                {" "}
                sebelum pukul <strong>{formatJamWib(data.batas_datang)}</strong>
              </>
            ) : (
              " sekarang"
            )}
            .
          </p>
          {data.batas_datang && <HitungMundur batas={data.batas_datang} />}
        </div>
      );
    case "duduk":
    case "hadir_sebagian":
      return (
        <div className="antrean-p__isi">
          <p className="antrean-p__besar">Selamat menikmati!</p>
          <p className="teks-redup">Terima kasih sudah menunggu.</p>
        </div>
      );
    case "dilewati":
      return (
        <div className="antrean-p__isi">
          <p className="antrean-p__besar">Antrean dilewati</p>
          <p className="teks-redup">Kamu tidak datang saat dipanggil. Silakan daftar lagi.</p>
          <Link className="tombol tombol--utama" to="/antrean">
            Daftar lagi
          </Link>
        </div>
      );
    case "batal":
      return (
        <div className="antrean-p__isi">
          <p className="antrean-p__besar">Antrean dibatalkan</p>
          <Link className="tombol tombol--utama" to="/antrean">
            Daftar lagi
          </Link>
        </div>
      );
    default:
      return null;
  }
}

function HitungMundur({ batas }) {
  const [sekarang, setSekarang] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setSekarang(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const sisa = Math.max(0, Math.floor((new Date(batas).getTime() - sekarang) / 1000));
  return (
    <p className="antrean-p__hitung-mundur" aria-live="off">
      {Math.floor(sisa / 60)}:{String(sisa % 60).padStart(2, "0")}
    </p>
  );
}

function MenuFavorit() {
  return (
    <section className="kartu">
      <h2 className="antrean-p__subjudul">Sambil menunggu, intip menu favorit</h2>
      <ol className="antrean-p__menu">
        {MENU_FAVORIT.map((menu, i) => (
          <li key={menu.nama}>
            <span className="antrean-p__peringkat">{i + 1}.</span>
            <div>
              <strong>{menu.nama}</strong>
              <span className="teks-redup">{menu.keterangan}</span>
            </div>
            <span className="antrean-p__harga">mulai {formatRupiah(menu.hargaMulai)}</span>
          </li>
        ))}
      </ol>
      <Link className="tombol tombol--garis tombol--penuh menu-favorit__lengkap" to="/menu">
        Lihat menu lengkap
      </Link>
    </section>
  );
}
