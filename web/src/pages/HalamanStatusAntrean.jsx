import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import DialogKonfirmasi from "../components/DialogKonfirmasi";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { FOTO_SAUNG } from "../data/foto";
import { fotoMenu } from "../data/fotoMenu";
import { MENU_FAVORIT } from "../data/menuFavorit";
import { api, getErrorMessage } from "../lib/api";
import { STATUS_AKTIF, formatJamWib, formatRupiah, hapusTokenAntrean } from "../lib/antrean";
import { buatSoketPelanggan } from "../lib/socket";
import "./HalamanAntreanPelanggan.css";

// Halaman status antrean pelanggan: GET /public/queue/:token + real-time (event antrean:status).
// Kontrak: "Event = kabar, REST = sumber kebenaran" → setiap (kembali) tersambung, data diambil ulang.
// Selama menunggu, pelanggan bisa pre-order (/antrean/:token/pesan); pesanan itu dikirim ke dapur setelah duduk.

const AMBIL_ULANG_MS = 30_000; // cadangan kalau sambungan real-time putus
const TAHAP = [
  ["menunggu", "Menunggu"],
  ["dipanggil", "Dipanggil"],
  ["duduk", "Duduk"],
];
const URUTAN_TAHAP = { menunggu: 0, dipanggil: 1, hadir_sebagian: 2, duduk: 2 };

export default function HalamanStatusAntrean() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [tidakDitemukan, setTidakDitemukan] = useState(false);
  const [tersambung, setTersambung] = useState(false);
  const [konfirmasiBatal, setKonfirmasiBatal] = useState(false);
  const [konfirmasiHapus, setKonfirmasiHapus] = useState(false);
  const statusSebelumnya = useRef(null);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get(`/public/queue/${token}`);
      setData(res.data);
      setGalat("");
      // Token di HP baru dilepas setelah antrean benar-benar berakhir (duduk/dilewati/batal). hadir_sebagian masih
      // aktif di backend (sisa rombongan belum datang), jadi pintasan di halaman daftar tetap ada
      if (!STATUS_AKTIF.includes(res.data.status)) hapusTokenAntrean();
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
    // Isi event sama bentuknya dengan bagian jawaban REST, jadi cukup digabung. Selain posisi yang bergeser
    // (masih menunggu), status baru juga mengubah pre-order (ikut batal, bisa dikirim), jadi diambil ulang
    const saatStatusBerubah = (isi) => {
      setData((lama) => (lama ? { ...lama, ...isi } : lama));
      if (isi.status !== "menunggu") void muat();
    };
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

  // Saat giliran tiba: HP bergetar sekali dan judul tab berubah, supaya terlihat walau tab lain sedang dibuka
  const status = data?.status;
  const nomor = data?.nomor;
  useEffect(() => {
    if (!status) return;
    const judulAsli = document.title;
    if (status === "dipanggil") {
      if (statusSebelumnya.current && statusSebelumnya.current !== "dipanggil") navigator.vibrate?.([200, 100, 200]);
      document.title = `Giliran kamu · ${nomor}`;
    }
    statusSebelumnya.current = status;
    return () => {
      document.title = judulAsli;
    };
  }, [status, nomor]);

  async function batalkan() {
    try {
      await api.patch(`/public/queue/${token}/cancel`);
      hapusTokenAntrean();
      await muat();
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setKonfirmasiBatal(false);
    }
  }

  async function hapusPreOrder() {
    try {
      await api.delete(`/public/queue/${token}/pre-order`);
      await muat();
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setKonfirmasiHapus(false);
    }
  }

  if (tidakDitemukan) {
    return (
      <KerangkaPelanggan
        label="Status antrean"
        judul="Pantau giliranmu"
        foto={FOTO_SAUNG}
        kembali="/"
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

  if (!data) {
    return (
      <KerangkaPelanggan
        label="Status antrean"
        judul="Pantau giliranmu"
        foto={FOTO_SAUNG}
        kembali="/"
        kembaliRiwayat={false}
      >
        {galat ? (
          <p className="pesan-error" role="alert">
            <Ikon nama="peringatan" />
            <span>{galat}</span>
          </p>
        ) : (
          <div className="tiket" aria-busy="true" aria-label="Memuat status antrean">
            <div className="tiket__atas">
              <span className="kerangka-muat" style={{ width: 96, height: 16 }} />
              <span className="kerangka-muat" style={{ width: 160, height: 56, marginTop: 12 }} />
              <span className="kerangka-muat" style={{ width: 140, height: 16, marginTop: 12 }} />
            </div>
          </div>
        )}
      </KerangkaPelanggan>
    );
  }

  const bisaBatal = ["menunggu", "dipanggil"].includes(data.status);

  return (
    <KerangkaPelanggan kembali="/" kembaliRiwayat={false}
      label="Status antrean"
      judul="Pantau giliranmu"
      foto={FOTO_SAUNG}
      konteksAsisten={{ queue_token: token }}
    >
      <p className="tak-terlihat" aria-live="polite">
        {data.status === "dipanggil" ? `Sekarang giliran kamu, nomor ${data.nomor}` : ""}
      </p>

      <section className={`tiket tiket--${data.status} muncul`} aria-labelledby="judul-tiket">
        <div className="tiket__atas">
          <div className="tiket__baris">
            <p id="judul-tiket" className="teks-redup">
              Nomor antrean
            </p>
            <p className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
              {tersambung ? "Diperbarui otomatis" : "Menyambungkan"}
            </p>
          </div>
          <p className="tiket__nomor">{data.nomor}</p>
          <p className="tiket__siapa">
            {data.nama} · <span className="angka">{data.jumlah_orang}</span> orang
          </p>
        </div>
        <div className="tiket__sobek" aria-hidden="true" />
        <div className="tiket__bawah">
          {data.status in URUTAN_TAHAP && <Tahap status={data.status} />}
          <IsiStatus data={data} />
        </div>
      </section>

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      <KartuPreOrder data={data} token={token} onHapus={() => setKonfirmasiHapus(true)} />

      {data.status === "menunggu" && !data.pre_order && <MenuFavorit />}

      {(bisaBatal || data.link_wa_outlet) && (
        <div className="aksi-pelanggan">
          {data.link_wa_outlet && (
            <a className="tombol tombol--garis" href={data.link_wa_outlet} target="_blank" rel="noreferrer">
              <Ikon nama="pesan" />
              Hubungi restoran
            </a>
          )}
          {bisaBatal && (
            <button type="button" className="tombol tombol--hantu" onClick={() => setKonfirmasiBatal(true)}>
              Batal antre
            </button>
          )}
        </div>
      )}

      {konfirmasiBatal && (
        <DialogKonfirmasi
          judul="Batal antre?"
          pesan={
            data.pre_order
              ? `Nomor ${data.nomor} akan dilepas dan pre-order ikut dibatalkan. Kalau masih ingin makan di sini, kamu perlu daftar ulang.`
              : `Nomor ${data.nomor} akan dilepas. Kalau masih ingin makan di sini, kamu perlu daftar ulang.`
          }
          labelSetuju="Ya, batalkan"
          bahaya
          onSetuju={batalkan}
          onTutup={() => setKonfirmasiBatal(false)}
        />
      )}

      {konfirmasiHapus && (
        <DialogKonfirmasi
          judul="Hapus pre-order?"
          pesan="Menu yang sudah dipilih dihapus. Kamu tetap di antrean dan masih bisa memesan dari meja nanti."
          labelSetuju="Hapus pre-order"
          bahaya
          onSetuju={hapusPreOrder}
          onTutup={() => setKonfirmasiHapus(false)}
        />
      )}
    </KerangkaPelanggan>
  );
}

/**
 * Pre-order: ajakan memesan selama masih antre, atau isi pre-order yang sudah tersimpan (bisa diubah / dihapus
 * sampai dikirim ke dapur setelah duduk).
 */
function KartuPreOrder({ data, token, onHapus }) {
  const po = data.pre_order;

  if (!po) {
    if (!data.bisa_pre_order) return null;
    return (
      <section className="kartu pre-order-ajak" aria-labelledby="judul-pre-order">
        <span className="pre-order-ajak__ikon">
          <Ikon nama="garpu" />
        </span>
        <div>
          <h2 id="judul-pre-order" className="pre-order__judul">
            Pesan dulu sambil menunggu
          </h2>
          <p className="teks-redup">Pilih menu sekarang. Pesananmu dikirim ke dapur begitu kamu duduk, jadi lebih cepat datang.</p>
        </div>
        <Link className="tombol tombol--utama tombol--penuh pre-order-ajak__tombol" to={`/antrean/${token}/pesan`}>
          Pilih menu
        </Link>
      </section>
    );
  }

  const terkirim = po.status !== "pre_order";
  const sudahDuduk = ["duduk", "hadir_sebagian"].includes(data.status);
  return (
    <section className="kartu pre-order" aria-labelledby="judul-pre-order">
      <div className="pre-order__kepala">
        <h2 id="judul-pre-order" className="pre-order__judul">
          Pre-order kamu
        </h2>
        <span className={"tag" + (terkirim ? " tag--hijau" : "")}>
          {terkirim ? "Sudah dikirim ke dapur" : sudahDuduk ? "Segera dikirim pelayan" : "Dikirim saat duduk"}
        </span>
      </div>
      <ul className="pre-order__items">
        {po.items
          .filter((i) => !i.dibatalkan)
          .map((i) => (
            <li key={i.id}>
              <span className="angka">{i.jumlah}×</span>
              <span>
                {i.nama_varian === "Reguler" ? i.nama_menu : `${i.nama_menu} (${i.nama_varian})`}
                {i.catatan && <small>{i.catatan}</small>}
              </span>
              <span className="angka">{formatRupiah(i.subtotal)}</span>
            </li>
          ))}
      </ul>
      {po.catatan && <p className="pre-order__catatan">Catatan: {po.catatan}</p>}
      <p className="pre-order__total">
        <span>Total</span>
        <strong className="angka">{formatRupiah(po.total)}</strong>
      </p>
      {!terkirim && data.bisa_pre_order && (
        <div className="pre-order__aksi">
          <Link className="tombol tombol--garis" to={`/antrean/${token}/pesan`}>
            Ubah pre-order
          </Link>
          <button type="button" className="tombol tombol--hantu" onClick={onHapus}>
            Hapus
          </button>
        </div>
      )}
    </section>
  );
}

function Tahap({ status }) {
  const sekarang = URUTAN_TAHAP[status];
  return (
    <ol className="tahap" aria-label="Tahap antrean">
      {TAHAP.map(([kunci, label], i) => (
        <li
          key={kunci}
          className={i < sekarang ? "tahap--selesai" : i === sekarang ? "tahap--aktif" : undefined}
          aria-current={i === sekarang ? "step" : undefined}
        >
          {label}
        </li>
      ))}
    </ol>
  );
}

function IsiStatus({ data }) {
  switch (data.status) {
    case "menunggu":
      return (
        <div className="status-isi">
          <div className="status-angka">
            <div>
              <strong key={`posisi-${data.posisi}`} className="angka">
                {data.posisi ?? "–"}
              </strong>
              <span>posisi kamu</span>
            </div>
            <div>
              <strong key={`depan-${data.antrean_di_depan}`} className="angka">
                {data.antrean_di_depan ?? "–"}
              </strong>
              <span>grup di depan</span>
            </div>
          </div>
          {data.estimasi_min !== null && data.estimasi_max !== null && (
            <p className="status-estimasi">
              <Ikon nama="jam" />
              <span>
                Perkiraan menunggu{" "}
                <strong className="angka">
                  {data.estimasi_max === 0 ? "sebentar lagi" : `${data.estimasi_min}–${data.estimasi_max} menit`}
                </strong>
              </span>
            </p>
          )}
        </div>
      );
    case "dipanggil":
      return (
        <div className="status-isi">
          <h2 className="status-judul">Sekarang giliran kamu</h2>
          <p>
            Datang ke penerima tamu
            {data.batas_datang ? (
              <>
                {" "}
                sebelum pukul <strong className="angka">{formatJamWib(data.batas_datang)}</strong>
              </>
            ) : (
              " sekarang"
            )}
          </p>
          {data.batas_datang && <HitungMundur batas={data.batas_datang} />}
        </div>
      );
    case "duduk":
    case "hadir_sebagian":
      return (
        <div className="status-isi">
          <h2 className="status-judul">Selamat menikmati</h2>
          <p className="teks-redup">Terima kasih sudah menunggu</p>
        </div>
      );
    case "dilewati":
      return (
        <div className="status-isi">
          <h2 className="status-judul">Antrean dilewati</h2>
          <p className="teks-redup">Kamu tidak datang saat dipanggil. Silakan daftar lagi.</p>
          <Link className="tombol tombol--utama tombol--penuh" to="/antrean">
            Daftar lagi
          </Link>
        </div>
      );
    case "batal":
      return (
        <div className="status-isi">
          <h2 className="status-judul">Antrean dibatalkan</h2>
          <Link className="tombol tombol--utama tombol--penuh" to="/antrean">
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
    <div className={"hitung-mundur" + (sisa <= 60 ? " hitung-mundur--hampir" : "")}>
      <p className="hitung-mundur__angka angka" aria-hidden="true">
        {Math.floor(sisa / 60)}:{String(sisa % 60).padStart(2, "0")}
      </p>
      <p className="teks-redup">
        {sisa === 0 ? "Waktu hadir habis" : "Lewat dari itu, antrean dilewati otomatis"}
      </p>
    </div>
  );
}

function MenuFavorit() {
  return (
    <section className="kartu menu-favorit" aria-labelledby="judul-menu">
      <h2 id="judul-menu" className="menu-favorit__judul">
        Sambil menunggu, intip menu favorit
      </h2>
      <ol className="menu-favorit__daftar">
        {MENU_FAVORIT.map((menu, i) => (
          <li key={menu.nama}>
            {/* Foto menu (revisi 7 Des) supaya tamu langsung punya gambaran; nomor urut menempel di pojoknya */}
            <span className="menu-favorit__foto">
              {fotoMenu(menu) ? (
                <img src={fotoMenu(menu)} alt="" width={400} height={400} loading="lazy" decoding="async" />
              ) : (
                <span className="menu-favorit__huruf" aria-hidden="true">
                  {menu.nama.charAt(0)}
                </span>
              )}
              <span className="menu-favorit__urut angka">{i + 1}</span>
            </span>
            <div>
              <p className="menu-favorit__nama">{menu.nama}</p>
              <p className="teks-redup">{menu.keterangan}</p>
            </div>
            <p className="menu-favorit__harga">
              <small>mulai</small>
              <span className="angka">{formatRupiah(menu.hargaMulai)}</span>
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
