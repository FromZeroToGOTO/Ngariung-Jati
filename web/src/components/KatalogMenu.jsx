import { useId, useMemo, useState } from "react";
import { formatRupiah } from "../lib/antrean";
import { PREFERENSI, saringMenu } from "../lib/menu";
import { usePajakPersen } from "../lib/pajak";
import { fotoMenu } from "../data/fotoMenu";
import Ikon from "./Ikon";
import { RatingMenu } from "./UlasanMenu";
import "./KatalogMenu.css";

/**
 * Potongan menu digital yang dipakai bersama:
 *   - halaman menu pelanggan (/menu), hanya melihat
 *   - pemesanan lewat QR meja (tahap berikutnya), lewat slot `aksi` di setiap baris
 *   - halaman "Menu habis" staf, lewat slot `aksi` dan `varian`
 * Data = jawaban GET /public/menu atau GET /menu: { kategori: [{ kategori, label, items }] }.
 */

/** Keadaan penyaring (kategori, kata kunci, preferensi, habis saja) + hasil saringannya */
export function useSaringMenu(data) {
  const [kategoriDipilih, setKategoriDipilih] = useState("semua");
  const [cari, setCari] = useState("");
  const [preferensi, setPreferensi] = useState(() => new Set());
  const [hanyaHabis, setHanyaHabis] = useState(false);

  const tampil = useMemo(
    () => (data ? saringMenu(data.kategori, { kategoriDipilih, cari, preferensi, hanyaHabis }) : null),
    [data, kategoriDipilih, cari, preferensi, hanyaHabis],
  );

  const aktif = kategoriDipilih !== "semua" || cari.trim() !== "" || preferensi.size > 0 || hanyaHabis;
  const aturUlang = () => {
    setKategoriDipilih("semua");
    setCari("");
    setPreferensi(new Set());
    setHanyaHabis(false);
  };
  const ubahPreferensi = (kunci) =>
    setPreferensi((lama) => {
      const baru = new Set(lama);
      if (baru.has(kunci)) baru.delete(kunci);
      else baru.add(kunci);
      return baru;
    });

  return {
    tampil,
    aktif,
    aturUlang,
    kategoriDipilih,
    setKategoriDipilih,
    cari,
    setCari,
    preferensi,
    ubahPreferensi,
    hanyaHabis,
    setHanyaHabis,
  };
}

/**
 * Kotak cari + tombol "Saring" dalam satu baris, lalu pil kategori (satu baris, digeser ke samping).
 * Revisi 8 Des (no. 4): pil preferensi (pelanggan) / "Habis saja" (staf) disembunyikan di balik tombol "Saring",
 * supaya alat yang menempel di atas layar tidak menumpuk tiga baris dan menutupi menu.
 * `lengket` menempelkan alat di atas layar saat daftar di-scroll.
 */
export function AlatMenu({ data, saring, modus = "pelanggan", lengket = true }) {
  const idCari = useId();
  const idSaring = useId();
  const [bukaSaring, setBukaSaring] = useState(false);
  const kategori = data?.kategori ?? [];
  const jumlahSaring = modus === "staf" ? Number(saring.hanyaHabis) : saring.preferensi.size;
  return (
    <div className={"alat-menu" + (lengket ? " alat-menu--lengket" : "")}>
      <div className="alat-menu__baris">
        <label className="alat-menu__cari" htmlFor={idCari}>
          <Ikon nama="cari" />
          <span className="tak-terlihat">Cari menu</span>
          <input
            id={idCari}
            type="search"
            value={saring.cari}
            onChange={(e) => saring.setCari(e.target.value)}
            placeholder="Cari menu, mis. nila, sambal, jus"
            autoComplete="off"
            enterKeyHint="search"
          />
        </label>
        <button
          type="button"
          className={"alat-menu__saring" + (jumlahSaring > 0 ? " alat-menu__saring--aktif" : "")}
          aria-expanded={bukaSaring}
          aria-controls={idSaring}
          onClick={() => setBukaSaring((x) => !x)}
        >
          <Ikon nama="saring" ukuran={18} />
          Saring
          {jumlahSaring > 0 && <span className="alat-menu__hitung angka">{jumlahSaring}</span>}
        </button>
      </div>

      <div className="alat-menu__pil" role="group" aria-label="Kategori">
        <Pil aktif={saring.kategoriDipilih === "semua"} onClick={() => saring.setKategoriDipilih("semua")}>
          Semua
        </Pil>
        {kategori.map((k) => (
          <Pil
            key={k.kategori}
            aktif={saring.kategoriDipilih === k.kategori}
            onClick={() => saring.setKategoriDipilih(k.kategori)}
          >
            {k.label}
          </Pil>
        ))}
      </div>

      {bukaSaring && (
        <div id={idSaring} className="alat-menu__pil alat-menu__pil--kecil alat-menu__panel" role="group" aria-label="Saring">
          {modus === "staf" ? (
            <Pil aktif={saring.hanyaHabis} onClick={() => saring.setHanyaHabis((x) => !x)} kecil>
              Habis saja
            </Pil>
          ) : (
            PREFERENSI.map((p) => (
              <Pil key={p.kunci} aktif={saring.preferensi.has(p.kunci)} onClick={() => saring.ubahPreferensi(p.kunci)} kecil>
                {p.label}
              </Pil>
            ))
          )}
          {saring.aktif && (
            <button type="button" className="tautan tautan--netral alat-menu__hapus" onClick={saring.aturUlang}>
              Hapus saringan
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Pil({ aktif, onClick, kecil = false, children }) {
  return (
    <button
      type="button"
      className={"pil-menu" + (kecil ? " pil-menu--kecil" : "")}
      aria-pressed={aktif}
      onClick={onClick}
    >
      {kecil && aktif && <Ikon nama="centang" ukuran={14} />}
      {children}
    </button>
  );
}

/** Daftar per kategori. `renderItem(menu)` membuat satu baris (bawaan: ItemMenu tanpa aksi) */
export function DaftarMenu({ tampil, saring, renderItem }) {
  const pajakPersen = usePajakPersen();
  if (tampil === null) {
    return (
      <div className="daftar-menu" aria-busy="true" aria-label="Memuat menu">
        {[0, 1].map((i) => (
          <div key={i} className="kartu daftar-menu__kartu">
            {[0, 1, 2, 3].map((j) => (
              <div key={j} className="item-menu">
                <span className="kerangka-muat item-menu__foto" />
                <span className="kerangka-muat" style={{ width: "55%", height: 16 }} />
                <span className="kerangka-muat" style={{ width: 64, height: 16 }} />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  if (tampil.length === 0) {
    return (
      <div className="kosong">
        <p className="kosong__judul">Menu tidak ditemukan</p>
        <p className="teks-redup">Coba kata lain atau hapus saringan</p>
        {saring?.aktif && (
          <button type="button" className="tautan" onClick={saring.aturUlang} style={{ alignSelf: "center" }}>
            Hapus saringan
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="daftar-menu">
      {pajakPersen > 0 && (
        <p className="daftar-menu__pajak teks-redup">
          <Ikon nama="info" ukuran={14} /> Harga belum termasuk pajak {pajakPersen}%, ditambahkan di tagihan.
        </p>
      )}
      {tampil.map((k) => (
        <section key={k.kategori} className="daftar-menu__bagian" aria-labelledby={`kategori-${k.kategori}`}>
          <h2 id={`kategori-${k.kategori}`} className="daftar-menu__judul">
            {k.label}
            <span className="angka">{k.items.length}</span>
          </h2>
          <ul className="kartu daftar-menu__kartu">
            {k.items.map((m) => (renderItem ? renderItem(m) : <ItemMenu key={m.id} menu={m} />))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Foto kotak di kiri baris menu. Belum ada foto: huruf pertama nama menu, supaya barisnya tetap rata */
function FotoMenu({ menu }) {
  const [gagal, setGagal] = useState(false);
  const src = fotoMenu(menu);
  if (!src || gagal) {
    return (
      <span className="item-menu__foto item-menu__foto--kosong" aria-hidden="true">
        {menu.nama.charAt(0)}
      </span>
    );
  }
  return (
    <img className="item-menu__foto" src={src} alt="" width={400} height={400} loading="lazy" decoding="async" onError={() => setGagal(true)} />
  );
}

/**
 * Satu baris menu: foto, nama, tanda andalan dan terlaris (jempol best seller), deskripsi, rating ulasan ("Lihat ulasan"),
 * harga (mulai), ukuran.
 * `aksi` = isi kolom kanan di bawah harga (mis. tombol Tambah atau sakelar habis).
 * `varian` = pengganti daftar ukuran bawaan, tampil selebar kartu di bawah baris (mis. sakelar per ukuran).
 * `labelHabis` = false: harga tetap tampil walau habis (halaman staf sudah punya sakelar Ada/Habis).
 */
export function ItemMenu({ menu, aksi, varian, labelHabis = true }) {
  const habis = !menu.bisa_dipesan;
  const banyakUkuran = menu.varian.length > 1;
  return (
    <li className={"item-menu" + (habis ? " item-menu--habis" : "")}>
      <FotoMenu menu={menu} />
      <div className="item-menu__isi">
        <p className="item-menu__nama">
          {menu.nama}
          {menu.andalan && <span className="tag tag--aksen">Andalan</span>}
          {menu.terlaris && (
            <span className="tag tag--terlaris" title="Paling banyak dipesan">
              <Ikon nama="jempol" ukuran={14} />
              Terlaris
            </span>
          )}
          {menu.aktif === false && <span className="tag">Tidak dijual</span>}
        </p>
        {menu.deskripsi && <p className="item-menu__deskripsi">{menu.deskripsi}</p>}
        <RatingMenu menu={menu} />
        {!varian && banyakUkuran && (
          <p className="item-menu__varian angka">
            {menu.varian.map((v) => (
              <span key={v.id} className={v.bisa_dipesan ? undefined : "item-menu__varian--habis"}>
                {v.nama} {formatRupiah(v.harga)}
                {!v.bisa_dipesan && !habis && " (habis)"}
              </span>
            ))}
          </p>
        )}
      </div>
      <div className="item-menu__kanan">
        {habis && labelHabis ? (
          <span className="tag tag--habis">Habis</span>
        ) : (
          menu.harga_mulai !== null && (
            <p className="item-menu__harga angka">
              {banyakUkuran && <small>mulai</small>}
              {formatRupiah(menu.harga_mulai)}
            </p>
          )
        )}
        {aksi}
      </div>
      {varian && <div className="item-menu__bawah">{varian}</div>}
    </li>
  );
}
