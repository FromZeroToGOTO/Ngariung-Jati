import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import AsistenChat from "../components/AsistenChat";
import Ikon from "../components/Ikon";
import MarkSumping from "../components/MarkSumping";
import PanduanPorsi from "../components/PanduanPorsi";
import { fotoMenu } from "../data/fotoMenu";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import fotoDepan from "../assets/foto/login-warung.webp";
import fotoDepanKecil from "../assets/foto/login-warung-768.webp";
import fotoSawah from "../assets/foto/depan-sawah.webp";
import fotoSaung from "../assets/foto/saung.webp";
import fotoSaungKecil from "../assets/foto/saung-768.webp";
import fotoAsap from "../assets/foto/depan-asap.webp";
import fotoKayu from "../assets/foto/dalam-kayu.webp";
import fotoPintu from "../assets/foto/depan-ramai.webp";
import "./HalamanBeranda.css";

// Beranda / landing page pelanggan (/): mengenalkan Warung Pengkolan Jati 2 untuk yang membuka alamat situs
// langsung, lalu mengarahkan ke waiting list, menu, dan booking. Data dari GET /public/info (jam, alamat,
// fasilitas, aturan booking; diambil ulang tiap menit supaya status buka/tutup tetap benar) dan GET /public/menu
// (menu andalan + terlaris yang punya foto). Pelanggan di warung tetap masuk lewat QR (/antrean, /m/:qr).

const formatJam = (jam) => jam.replace(":", ".");
const linkWa = (wa) => `https://wa.me/${wa}`;
const linkPeta = (alamat) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(alamat)}`;

const JUMLAH_UNGGULAN = 4;
const JUMLAH_TEMAN = 4;

const GALERI = [
  { src: fotoSaung, srcSet: `${fotoSaungKecil} 768w, ${fotoSaung} 1100w`, alt: "Saung bambu dengan lampion anyaman", label: "Saung bambu", kelas: "besar" },
  { src: fotoAsap, alt: "Asap dari dapur bakaran di samping warung", label: "Dapur bakaran", kelas: "tinggi", posisi: "50% 70%" },
  { src: fotoKayu, alt: "Ruang makan dengan kursi dan meja kayu", label: "Ruang makan kayu", posisi: "50% 60%" },
  { src: fotoPintu, alt: "Bagian depan warung dengan papan nama dan tanaman", label: "Pintu masuk", posisi: "50% 40%" },
];

const LANGKAH = [
  {
    judul: "Ambil nomor antrean",
    isi: "Meja penuh? Scan QR di pintu masuk dan isi nama serta jumlah orang. Posisi dan perkiraan waktu tunggumu diperbarui otomatis di HP.",
  },
  {
    judul: "Duduk, scan QR meja",
    isi: "Pelayan memberi PIN 4 angka. Masukkan sekali, lalu semua HP di mejamu bisa memesan langsung ke dapur.",
  },
  {
    judul: "Pantau, lalu bayar",
    isi: "Lihat pesananmu dimasak sampai disajikan. Minta tagihan, lalu bayar sekaligus dengan QRIS atau di kasir.",
  },
];

/** Menu unggulan (andalan dulu, lalu terlaris) dan teman makan (terlaris kategori lain), hanya yang punya foto */
function pilihMenu(kategori) {
  const semua = kategori.flatMap((k) => k.items.map((m) => ({ ...m, kategori: k.kategori, foto: fotoMenu(m) })));
  const berfoto = semua.filter((m) => m.foto && m.harga_mulai !== null);
  const unggulan = berfoto
    .filter((m) => m.kategori === "makanan" && (m.andalan || m.terlaris))
    .slice(0, JUMLAH_UNGGULAN);
  const sudah = new Set(unggulan.map((m) => m.id));
  const teman = berfoto.filter((m) => !sudah.has(m.id) && m.kategori !== "makanan" && m.terlaris).slice(0, JUMLAH_TEMAN);
  return { unggulan, teman, jumlah: semua.length, lauk: pilihLauk(semua) };
}

/** Bakakak dan nila untuk panduan porsi. Nila ada beberapa masakan: ambil yang masih bisa dipesan, lalu termurah */
function pilihLauk(semua) {
  const berharga = semua.filter((m) => m.harga_mulai !== null);
  const termurah = (daftar) =>
    [...daftar].sort((a, b) => b.bisa_dipesan - a.bisa_dipesan || a.harga_mulai - b.harga_mulai)[0];
  return {
    bakakak: termurah(berharga.filter((m) => m.nama.toLowerCase().startsWith("bakakak"))),
    nila: termurah(berharga.filter((m) => m.nama.toLowerCase().startsWith("nila"))),
  };
}

export default function HalamanBeranda() {
  const [info, setInfo] = useState(null);
  const [menu, setMenu] = useState(null);
  const [galat, setGalat] = useState("");
  const akarRef = useRef(null);

  useEffect(() => {
    let batal = false;
    const muat = () =>
      api
        .get("/public/info")
        .then(({ data }) => {
          if (batal) return;
          setInfo(data.data);
          setGalat("");
        })
        .catch((error) => !batal && setGalat(getErrorMessage(error)));
    void muat();
    const pewaktu = setInterval(() => void muat(), 60_000);

    // Menu hanya pelengkap: gagal dimuat cukup menyembunyikan bagian menu, tanpa pesan galat
    api
      .get("/public/menu")
      .then(({ data }) => !batal && setMenu(pilihMenu(data.data.kategori)))
      .catch(() => !batal && setMenu({ unggulan: [], teman: [], jumlah: 0 }));

    return () => {
      batal = true;
      clearInterval(pewaktu);
    };
  }, []);

  // Efek riak saat tombol ditekan: titik tekan disimpan di --x/--y, lalu kelas lp-riak dipasang ulang supaya
  // animasinya (HalamanBeranda.css) diputar dari awal di setiap tekanan
  useEffect(() => {
    const akar = akarRef.current;
    if (!akar) return undefined;
    const tekan = (e) => {
      const tombol = e.target.closest(".lp-tombol");
      if (!tombol) return;
      const kotak = tombol.getBoundingClientRect();
      tombol.style.setProperty("--x", `${e.clientX - kotak.left}px`);
      tombol.style.setProperty("--y", `${e.clientY - kotak.top}px`);
      tombol.classList.remove("lp-riak");
      void tombol.offsetWidth; // paksa browser menghitung ulang supaya animasi bisa diulang
      tombol.classList.add("lp-riak");
    };
    akar.addEventListener("pointerdown", tekan);
    return () => akar.removeEventListener("pointerdown", tekan);
  }, []);

  // Animasi muncul saat di-scroll: elemen [data-muncul] baru tampil begitu masuk layar. Kelas lp--animasi
  // dipasang lewat JS, jadi tanpa JS / tanpa IntersectionObserver semua isi tetap terlihat. Dijalankan ulang
  // setelah info dan menu datang karena bagiannya baru dirender saat itu.
  useEffect(() => {
    const akar = akarRef.current;
    if (!akar || !("IntersectionObserver" in window)) return undefined;
    akar.classList.add("lp--animasi");
    const pengamat = new IntersectionObserver(
      (entri) => {
        for (const e of entri) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("lp-terlihat");
          pengamat.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    akar.querySelectorAll("[data-muncul]:not(.lp-terlihat)").forEach((el) => pengamat.observe(el));
    return () => pengamat.disconnect();
  }, [info, menu]);

  return (
    <div className="lp" ref={akarRef}>
      {/* ============ Hero ============ */}
      <header className="lp-hero">
        <img
          className="lp-hero__foto"
          src={fotoDepan}
          srcSet={`${fotoDepanKecil} 768w, ${fotoDepan} 1254w`}
          sizes="100vw"
          alt="Tampak depan Warung Pengkolan Jati 2 dengan papan nama, atap genteng, dan pepohonan"
          fetchPriority="high"
        />
        <div className="lp-hero__redup" aria-hidden="true" />

        <nav className="lp-wadah lp-nav" aria-label="Navigasi utama">
          <Link className="lp-nav__merek" to="/">
            <MarkSumping varian="terang" ukuran={38} />
            <span>
              <span className="lp-nav__nama">Pengkolan Jati 2</span>
              <span className="lp-nav__kota">Cimalaka · Sumedang</span>
            </span>
          </Link>
          <div className="lp-nav__tautan">
            <a href="#menu">Menu</a>
            <a href="#porsi">Porsi</a>
            <a href="#cara">Cara pesan</a>
            <a href="#booking">Booking</a>
            <a href="#lokasi">Lokasi</a>
          </div>
          <Link className="lp-tombol lp-tombol--kaca lp-nav__aksi" to="/antrean">
            Masuk antrean
          </Link>
        </nav>

        <div className="lp-wadah lp-hero__isi">
          <div className="lp-hero__teks">
            <p className="lp-kicker lp-kicker--emas">Wilujeng sumping</p>
            <h1 className="lp-hero__judul">
              Masakan Sunda, <em>di saung</em>
              <br />
              tepi sawah.
            </h1>
            <p className="lp-hero__lead">
              Bakakak, nila bakar, dan sambal cobek di Warung Pengkolan Jati 2. Antre, pesan, dan bayar langsung dari HP.
            </p>
            <div className="lp-tombol-baris">
              <Link className="lp-tombol lp-tombol--utama" to="/antrean">
                <Ikon nama="tiket" ukuran={18} />
                Daftar waiting list
              </Link>
              <Link className="lp-tombol lp-tombol--kaca" to="/menu">
                Lihat menu
              </Link>
            </div>
          </div>

          <div className="lp-status" aria-live="polite">
            {galat && (
              <p className="lp-status__galat" role="alert">
                <Ikon nama="peringatan" ukuran={16} />
                {galat}
              </p>
            )}
            {info ? (
              <p className="lp-status__keadaan">
                <span className={"lp-status__titik" + (info.buka_sekarang ? " lp-status__titik--buka" : "")} aria-hidden="true" />
                {info.buka_sekarang ? "Buka sekarang" : "Sedang tutup"}
                <span className="lp-status__jam angka">
                  · {info.buka_sekarang ? `sampai ${formatJam(info.jam_tutup)}` : `buka ${formatJam(info.jam_buka)}`} WIB
                </span>
              </p>
            ) : (
              !galat && <span className="kerangka-muat lp-status__muat" />
            )}
            <div className="lp-status__garis" />
            <dl className="lp-status__fakta">
              <div>
                <dt>menu Sunda</dt>
                <dd className="angka">{menu?.jumlah || "–"}</dd>
              </div>
              <div>
                <dt>hari booking</dt>
                <dd>{info?.booking.hari ?? "–"}</dd>
              </div>
              <div>
                <dt>booking</dt>
                <dd>Tanpa DP</dd>
              </div>
            </dl>
          </div>
        </div>
      </header>

      <main>
        {/* ============ Tentang ============ */}
        <section className="lp-wadah lp-bagian lp-dua" aria-labelledby="judul-tentang">
          <div className="lp-tumpuk" data-muncul="">
            <p className="lp-kicker">Ngariung</p>
            <h2 id="judul-tentang" className="lp-judul">
              Tempat makan bareng keluarga, di bawah atap bambu.
            </h2>
            <p className="lp-paragraf">
              Ngariung artinya berkumpul. Di Pengkolan Jati 2 kamu makan di saung dan ruang terbuka, dikelilingi pohon dan
              sawah Cimalaka. Masakannya dimasak saat dipesan: dibakar, digoreng, atau diulek di cobek.
            </p>
          </div>
          <figure className="lp-tentang__foto" data-muncul="" style={{ "--tunda": "150ms" }}>
            <img src={fotoSawah} alt="Warung Pengkolan Jati 2 dengan papan nama, di tepi sawah dan gunung" loading="lazy" />
            {info && (
              <figcaption>
                <Ikon nama="lokasi" ukuran={16} />
                {info.alamat}
              </figcaption>
            )}
          </figure>
        </section>

        {/* ============ Menu andalan ============ */}
        {menu?.unggulan.length > 0 && (
          <section id="menu" className="lp-menu" aria-labelledby="judul-menu">
            <div className="lp-wadah lp-bagian lp-tumpuk lp-tumpuk--lebar">
              <div className="lp-kepala" data-muncul="">
                <div className="lp-tumpuk">
                  <p className="lp-kicker">Dari dapur kami</p>
                  <h2 id="judul-menu" className="lp-judul">
                    Yang paling sering dipesan
                  </h2>
                </div>
                <Link className="lp-tautan-panah" to="/menu">
                  Lihat {menu.jumlah} menu
                  <Ikon nama="kanan" ukuran={16} />
                </Link>
              </div>

              <ul className="lp-menu__grid">
                {menu.unggulan.map((m, i) => (
                  <li
                    key={m.id}
                    className={"lp-menu__item" + (m.bisa_dipesan ? "" : " lp-menu__item--habis")}
                    data-muncul=""
                    style={{ "--tunda": `${i * 90}ms` }}
                  >
                    <div className="lp-menu__foto">
                      <img src={m.foto} alt={m.nama} width={400} height={400} loading="lazy" />
                      {m.andalan && <span className="lp-menu__label">Andalan</span>}
                      {!m.bisa_dipesan && <span className="lp-menu__label lp-menu__label--habis">Habis hari ini</span>}
                    </div>
                    <div className="lp-menu__baris">
                      <h3>{m.nama}</h3>
                      <p className="angka">
                        {m.varian.length > 1 && <small>mulai </small>}
                        {formatRupiah(m.harga_mulai)}
                      </p>
                    </div>
                    {m.deskripsi && <p className="lp-menu__deskripsi">{m.deskripsi}</p>}
                  </li>
                ))}
              </ul>

              {menu.teman.length > 0 && (
                <div className="lp-menu__teman" data-muncul="">
                  <p>Teman makan yang sering ikut:</p>
                  <ul>
                    {menu.teman.map((m) => (
                      <li key={m.id}>
                        <img src={m.foto} alt="" width={28} height={28} loading="lazy" />
                        {m.nama}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ============ Panduan porsi ============ */}
        <PanduanPorsi lauk={menu?.lauk} pajakPersen={info?.pajak_persen} />

        {/* ============ Suasana ============ */}
        <section className="lp-wadah lp-bagian lp-bagian--tanpa-bawah lp-tumpuk lp-tumpuk--lebar" aria-labelledby="judul-suasana">
          <div className="lp-kepala" data-muncul="">
            <div className="lp-tumpuk">
              <p className="lp-kicker">Suasana</p>
              <h2 id="judul-suasana" className="lp-judul">
                Asap bakaran, kayu jati, <em>dan sawah.</em>
              </h2>
            </div>
            <p className="lp-paragraf lp-kepala__catatan">
              Pilih duduk di ruang makan kayu atau di saung terbuka. Gabung meja bisa diatur untuk rombongan.
            </p>
          </div>
          <div className="lp-galeri">
            {GALERI.map((g, i) => (
              <figure
                key={g.label}
                className={g.kelas ? `lp-galeri__${g.kelas}` : undefined}
                data-muncul=""
                style={{ "--tunda": `${i * 90}ms` }}
              >
                <img src={g.src} srcSet={g.srcSet} sizes="(min-width: 768px) 40vw, 100vw" alt={g.alt} loading="lazy" style={{ objectPosition: g.posisi }} />
                <figcaption>{g.label}</figcaption>
              </figure>
            ))}
          </div>
        </section>

        {/* ============ Cara pesan ============ */}
        <section id="cara" className="lp-wadah lp-bagian lp-tumpuk lp-tumpuk--lebar" aria-labelledby="judul-cara">
          <div className="lp-tumpuk lp-kepala__teks" data-muncul="">
            <p className="lp-kicker">Tanpa antre di depan</p>
            <h2 id="judul-cara" className="lp-judul">
              Dari datang sampai bayar, cukup pakai HP.
            </h2>
          </div>
          <ol className="lp-langkah">
            {LANGKAH.map((l, i) => (
              <li key={l.judul} data-muncul="" style={{ "--tunda": `${i * 120}ms` }}>
                <span className="lp-langkah__nomor angka" aria-hidden="true">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3>{l.judul}</h3>
                <p>{l.isi}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ============ Booking ============ */}
        <section id="booking" className="lp-booking" aria-labelledby="judul-booking">
          <div className="lp-wadah lp-bagian lp-dua lp-dua--atas">
            <div className="lp-tumpuk" data-muncul="">
              <p className="lp-kicker lp-kicker--emas">Datang rombongan?</p>
              <h2 id="judul-booking" className="lp-judul">
                Pesan tempat dulu, <em>tanpa DP.</em>
              </h2>
              <p className="lp-paragraf">
                Pilih tanggal dan jam, isi jumlah orang, dan mejamu disiapkan. Gabung meja untuk rombongan besar bisa diatur.
              </p>
              <div className="lp-tombol-baris">
                <Link className="lp-tombol lp-tombol--utama" to="/booking">
                  <Ikon nama="kalender" ukuran={18} />
                  Booking tempat
                </Link>
                {/* Pelanggan tidak login: link booking yang hilang dibuka lagi dengan kode + nomor HP (revisi 7 Des) */}
                <Link className="lp-tombol lp-tombol--kaca" to="/booking/cek">
                  <Ikon nama="cari" ukuran={18} />
                  Cek booking
                </Link>
              </div>
            </div>
            {info && (
              <dl className="lp-booking__fakta" data-muncul="" style={{ "--tunda": "150ms" }}>
                <div>
                  <dt>Hari</dt>
                  <dd>{info.booking.hari}</dd>
                </div>
                <div>
                  <dt>Paling lambat</dt>
                  <dd className="angka">{info.booking.min_jam_sebelum} jam sebelum</dd>
                </div>
                <div>
                  <dt>Toleransi telat</dt>
                  <dd className="angka">{info.booking.toleransi_telat_menit} menit</dd>
                </div>
              </dl>
            )}
          </div>
        </section>

        {/* ============ Lokasi ============ */}
        {info && (
          <section id="lokasi" className="lp-wadah lp-bagian" aria-labelledby="judul-lokasi">
            <div className="lp-lokasi" data-muncul="">
              <div className="lp-lokasi__isi">
                <div className="lp-tumpuk">
                  <p className="lp-kicker">Mampir ke sini</p>
                  <h2 id="judul-lokasi" className="lp-lokasi__judul">
                    Warung Pengkolan Jati 2
                  </h2>
                </div>
                <dl className="lp-lokasi__data">
                  <div>
                    <dt>Alamat</dt>
                    <dd>
                      {info.alamat}
                      <br />
                      <a href={linkPeta(info.alamat)} target="_blank" rel="noopener noreferrer">
                        Buka di Google Maps
                      </a>
                    </dd>
                  </div>
                  <div>
                    <dt>Jam buka</dt>
                    <dd className="angka">
                      {formatJam(info.jam_buka)}–{formatJam(info.jam_tutup)} WIB
                    </dd>
                  </div>
                  <div>
                    <dt>Fasilitas</dt>
                    <dd className="lp-lokasi__fasilitas">
                      {info.fasilitas.map((f) => (
                        <span key={f}>{f}</span>
                      ))}
                    </dd>
                  </div>
                </dl>
                <div className="lp-tombol-baris">
                  <a className="lp-tombol lp-tombol--garis" href={linkWa(info.wa)} target="_blank" rel="noopener noreferrer">
                    <Ikon nama="pesan" ukuran={18} />
                    Tanya lewat WhatsApp
                  </a>
                </div>
              </div>
              <img className="lp-lokasi__foto" src={fotoSaung} alt="Area makan saung dengan lampion anyaman" loading="lazy" />
            </div>
          </section>
        )}
      </main>

      {/* ============ Kaki ============ */}
      <footer className="lp-kaki">
        <div className="lp-wadah lp-kaki__isi">
          <p>
            <MarkSumping ukuran={22} />
            <span>
              <em>Hatur nuhun.</em> Antrean &amp; pesanan oleh{" "}
              <strong>
                sumping<span className="lp-kaki__ai">.ai</span>
              </strong>
            </span>
          </p>
          <Link className="lp-kaki__staf" to="/login">
            <Ikon nama="pengguna" ukuran={16} />
            Masuk sebagai staf
          </Link>
        </div>
      </footer>

      <AsistenChat />
    </div>
  );
}
