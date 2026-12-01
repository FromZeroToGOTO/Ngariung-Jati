import { useEffect, useId, useState } from "react";
import { formatJamWib, formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import { MAKS_JUMLAH, jumlahItem, jumlahMenuDiKeranjang, kunciBaris, totalKeranjang, ubahJumlah } from "../lib/keranjang";
import { keteranganBatal } from "../lib/tagihan";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import "./Pemesanan.css";
import "./DialogBatalPesanan.css";

// Potongan pemesanan dari meja: pengatur jumlah, pilih ukuran, keranjang (+ saran menu), daftar pesanan.

/** Pengatur jumlah ringkas [-] n [+]. Saat jumlah 1, tombol kurang menjadi hapus */
export function LangkahJumlah({ jumlah, onUbah, label, maks = MAKS_JUMLAH, kecil = false }) {
  return (
    <div className={"langkah-jumlah" + (kecil ? " langkah-jumlah--kecil" : "")} role="group" aria-label={`Jumlah ${label}`}>
      <button type="button" onClick={() => onUbah(jumlah - 1)} aria-label={jumlah <= 1 ? `Hapus ${label}` : `Kurangi ${label}`}>
        <Ikon nama={jumlah <= 1 ? "silang" : "kurang"} ukuran={16} />
      </button>
      <output className="angka" aria-live="polite">
        {jumlah}
      </output>
      <button type="button" onClick={() => onUbah(jumlah + 1)} disabled={jumlah >= maks} aria-label={`Tambah ${label}`}>
        <Ikon nama="tambah" ukuran={16} />
      </button>
    </div>
  );
}

/**
 * Tombol di baris menu: Tambah lalu pengatur jumlah (satu ukuran), atau Pilih ukuran (beberapa ukuran).
 * onUbah menerima fungsi pengubah keranjang (setKeranjang).
 */
export function AksiMenu({ menu, keranjang, onTambah, onPilih, onUbah }) {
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

/** Pilih ukuran + jumlah + catatan untuk menu dengan beberapa ukuran (Bakakak, Nila, Lemon Tea) */
export function DialogUkuran({ menu, onTutup, onTambah }) {
  const pertama = menu.varian.find((v) => v.bisa_dipesan);
  const [idVarian, setIdVarian] = useState(pertama?.id ?? null);
  const [jumlah, setJumlah] = useState(1);
  const [catatan, setCatatan] = useState("");
  const idCatatan = useId();
  const varian = menu.varian.find((v) => v.id === idVarian);

  return (
    <Dialog
      judul={menu.nama}
      keterangan={menu.deskripsi}
      onTutup={onTutup}
      kaki={
        <button
          type="button"
          className="tombol tombol--utama tombol--besar tombol--penuh"
          disabled={!varian}
          onClick={() => onTambah({ menu, varian, jumlah, catatan })}
        >
          Tambah ke keranjang · <span className="angka">{varian ? formatRupiah(varian.harga * jumlah) : "–"}</span>
        </button>
      }
    >
      <fieldset className="pilih-ukuran">
        <legend className="field__label">Ukuran</legend>
        {menu.varian.map((v) => (
          <label key={v.id} className={"pilih-ukuran__opsi" + (v.bisa_dipesan ? "" : " pilih-ukuran__opsi--habis")}>
            <input
              type="radio"
              name="ukuran"
              value={v.id}
              checked={idVarian === v.id}
              disabled={!v.bisa_dipesan}
              onChange={() => setIdVarian(v.id)}
            />
            <span className="pilih-ukuran__nama">{v.nama}</span>
            <span className="pilih-ukuran__harga angka">{v.bisa_dipesan ? formatRupiah(v.harga) : "Habis"}</span>
          </label>
        ))}
      </fieldset>

      <div className="pilih-ukuran__baris">
        <span className="field__label">Jumlah</span>
        <LangkahJumlah jumlah={jumlah} onUbah={(n) => setJumlah(Math.max(1, n))} label={menu.nama} />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={idCatatan}>
          Catatan <span className="teks-redup">(opsional)</span>
        </label>
        <input
          id={idCatatan}
          value={catatan}
          maxLength={200}
          onChange={(e) => setCatatan(e.target.value)}
          placeholder="Mis. bumbu dipisah"
          autoComplete="off"
        />
      </div>
    </Dialog>
  );
}

/**
 * Isi keranjang sebelum dikirim ke dapur: ubah jumlah, catatan per menu dan untuk pesanan,
 * saran menu (POST /public/recommendations), lalu kirim.
 * `habis` = Set id varian yang ditolak backend karena habis (ditandai merah).
 * Pre-order memakai teks sendiri (`labelKirim`, `keteranganKirim`), karena belum langsung dimasak.
 */
export function DialogKeranjang({
  baris,
  catatan,
  jumlahOrang,
  habis,
  galat,
  sedangKirim,
  onUbahJumlah,
  onUbahCatatanBaris,
  onUbahCatatan,
  onTambahSaran,
  onKirim,
  onTutup,
  labelKirim = "Kirim ke dapur",
  labelSedang = "Mengirim",
  keteranganKirim = "langsung dimasak setelah dikirim",
}) {
  const idCatatan = useId();
  const total = totalKeranjang(baris);

  return (
    <Dialog
      judul="Keranjang"
      keterangan={`${jumlahItem(baris)} item · ${keteranganKirim}`}
      onTutup={onTutup}
      lebar="560px"
      kaki={
        <>
          <p className="keranjang__total">
            <span>Total</span>
            <strong className="angka">{formatRupiah(total)}</strong>
          </p>
          <button
            type="button"
            className="tombol tombol--utama tombol--besar tombol--penuh"
            onClick={onKirim}
            disabled={sedangKirim || baris.length === 0}
          >
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            {sedangKirim ? labelSedang : labelKirim}
          </button>
        </>
      }
    >
      {/* Di atas supaya langsung terlihat (mis. menu yang baru saja habis) tanpa perlu menggulir */}
      {galat && (
        <div className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <div>
            <p>{galat.pesan}</p>
            {galat.rincian?.length > 0 && (
              <ul className="keranjang__rincian">
                {galat.rincian.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {baris.length === 0 ? (
        <p className="teks-redup">Keranjang kosong. Pilih menu dulu.</p>
      ) : (
        <ul className="keranjang">
          {baris.map((b) => (
            <BarisKeranjang
              key={b.kunci}
              baris={b}
              habis={habis.has(b.menu_variant_id)}
              onUbahJumlah={(n) => onUbahJumlah(b.kunci, n)}
              onUbahCatatan={(c) => onUbahCatatanBaris(b.kunci, c)}
            />
          ))}
        </ul>
      )}

      <div className="field">
        <label className="field__label" htmlFor={idCatatan}>
          Catatan untuk dapur <span className="teks-redup">(opsional)</span>
        </label>
        <input
          id={idCatatan}
          value={catatan}
          maxLength={200}
          onChange={(e) => onUbahCatatan(e.target.value)}
          placeholder="Mis. sambalnya dipisah"
          autoComplete="off"
        />
      </div>

      {baris.length > 0 && <SaranMenu baris={baris} jumlahOrang={jumlahOrang} onTambah={onTambahSaran} />}
    </Dialog>
  );
}

function BarisKeranjang({ baris, habis, onUbahJumlah, onUbahCatatan }) {
  const [bukaCatatan, setBukaCatatan] = useState(Boolean(baris.catatan));
  const [baruDibuka, setBaruDibuka] = useState(false); // dibuka lewat "+ Catatan": kursor langsung di kolom
  const [teks, setTeks] = useState(baris.catatan);

  // Keluar dari kolom: simpan catatan; kalau kosong, kolom kembali menjadi tombol "+ Catatan"
  function simpanCatatan() {
    const bersih = teks.trim();
    onUbahCatatan(bersih);
    setTeks(bersih);
    if (!bersih) {
      setBukaCatatan(false);
      setBaruDibuka(false);
    }
  }
  const nama = baris.banyak_ukuran ? `${baris.nama_menu} (${baris.nama_varian})` : baris.nama_menu;

  return (
    <li className={"keranjang__baris" + (habis ? " keranjang__baris--habis" : "")}>
      <div className="keranjang__isi">
        <p className="keranjang__nama">{nama}</p>
        <p className="keranjang__harga angka">
          {formatRupiah(baris.harga)}
          {habis && <span className="tag tag--habis">Habis</span>}
        </p>
        {bukaCatatan ? (
          <input
            className="keranjang__catatan"
            value={teks}
            maxLength={200}
            onChange={(e) => setTeks(e.target.value)}
            onBlur={simpanCatatan}
            autoFocus={baruDibuka}
            placeholder="Catatan, mis. tidak pedas"
            aria-label={`Catatan untuk ${nama}`}
            autoComplete="off"
          />
        ) : (
          <button
            type="button"
            className="tautan keranjang__tambah-catatan"
            onClick={() => {
              setBukaCatatan(true);
              setBaruDibuka(true);
            }}
          >
            + Catatan
          </button>
        )}
      </div>
      <LangkahJumlah jumlah={baris.jumlah} onUbah={onUbahJumlah} label={nama} kecil />
    </li>
  );
}

/** "Biasanya dipesan bersama": paling banyak 3 saran, diambil ulang saat isi keranjang berubah */
function SaranMenu({ baris, jumlahOrang, onTambah }) {
  const [saran, setSaran] = useState([]);
  const kunciKeranjang = baris.map((b) => b.menu_variant_id).sort().join(",");

  useEffect(() => {
    let batal = false;
    const jeda = setTimeout(() => {
      api
        .post("/public/recommendations", {
          keranjang: kunciKeranjang.split(",").map(Number),
          ...(jumlahOrang && { jumlah_orang: Math.min(30, jumlahOrang) }),
        })
        .then(({ data }) => {
          if (!batal) setSaran(data.data.items.slice(0, 3));
        })
        .catch(() => {
          if (!batal) setSaran([]); // saran hanya pelengkap, diam saja kalau gagal
        });
    }, 400);
    return () => {
      batal = true;
      clearTimeout(jeda);
    };
  }, [kunciKeranjang, jumlahOrang]);

  if (saran.length === 0) return null;
  return (
    <section className="saran" aria-labelledby="judul-saran">
      <h3 id="judul-saran" className="saran__judul">
        Biasanya dipesan bersama
      </h3>
      <ul className="saran__daftar">
        {saran.map((s) => (
          <li key={s.menu_variant_id} className="saran__item">
            <div>
              <p className="saran__nama">
                {s.nama}
                {s.nama_varian !== "Reguler" && <span className="teks-redup"> · {s.nama_varian}</span>}
              </p>
              <p className="saran__alasan">{s.alasan}</p>
            </div>
            <button type="button" className="tombol tombol--garis saran__tambah" onClick={() => onTambah(s)}>
              <Ikon nama="tambah" ukuran={16} />
              <span className="angka">{formatRupiah(s.harga)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const TAHAP_PESANAN = [
  ["diterima", "Diterima"],
  ["dimasak", "Dimasak"],
  ["siap_saji", "Siap"],
  ["disajikan", "Disajikan"],
];
const URUTAN_TAHAP = Object.fromEntries(TAHAP_PESANAN.map(([k], i) => [k, i]));

/** Pesanan meja ini, terbaru di atas, dengan tahap Diterima -> Dimasak -> Siap -> Disajikan */
/** Status pesanan yang menunya sudah tidak bisa dihapus sendiri oleh pelanggan (dapur sudah mulai memasak) */
const SUDAH_DIMASAK = ["dimasak", "siap_saji", "disajikan"];

/**
 * Daftar pesanan meja. Opsional (HP pelanggan, 1 Des):
 * `onHapusItem(pesanan, item)` = tombol "Hapus" pada menu yang belum dimasak;
 * `onPanggilPelayan` + `sudahDipanggil` = ajakan memanggil pelayan untuk membatalkan menu yang sudah dimasak.
 */
export function DaftarPesanan({ pesanan, onHapusItem, onPanggilPelayan, sudahDipanggil = false, memanggil = false }) {
  if (pesanan.length === 0) {
    return (
      <div className="kosong">
        <p className="kosong__judul">Belum ada pesanan</p>
        <p className="teks-redup">Pilih menu di tab Menu, lalu kirim ke dapur</p>
      </div>
    );
  }
  return (
    <ol className="daftar-pesanan">
      {[...pesanan].reverse().map((p, i) => (
        <li key={p.id} className={"kartu pesanan" + (p.status === "dibatalkan" ? " pesanan--batal" : "")}>
          <div className="pesanan__kepala">
            <p className="pesanan__judul">
              Pesanan {pesanan.length - i}
              <span className="teks-redup angka"> · {formatJamWib(p.waktu_masuk_dapur)}</span>
            </p>
            {p.status === "dibatalkan" ? (
              <span className="tag tag--habis">Dibatalkan</span>
            ) : (
              <span className={`tag tag--status-${p.status}`}>{TAHAP_PESANAN[URUTAN_TAHAP[p.status]]?.[1] ?? p.status}</span>
            )}
          </div>
          {p.status !== "dibatalkan" && (
            <ol className="pesanan__tahap" aria-label="Tahap pesanan">
              {TAHAP_PESANAN.map(([kunci, label], j) => (
                <li
                  key={kunci}
                  className={j < URUTAN_TAHAP[p.status] ? "selesai" : j === URUTAN_TAHAP[p.status] ? "aktif" : undefined}
                  aria-current={j === URUTAN_TAHAP[p.status] ? "step" : undefined}
                >
                  {label}
                </li>
              ))}
            </ol>
          )}
          {p.status === "dibatalkan" && <p className="pesanan__alasan">{keteranganBatal(p.dibatalkan_peran, p.alasan_batal)}</p>}
          <ul className="pesanan__items">
            {p.items.map((it) => (
              <li key={it.id} className={it.dibatalkan ? "pesanan__item--batal" : undefined}>
                <span className="angka">{it.jumlah}×</span>
                <span className="pesanan__nama">
                  <span className="pesanan__nama-teks">
                    {it.nama_menu}
                    {it.nama_varian !== "Reguler" && ` (${it.nama_varian})`}
                  </span>
                  {it.catatan && <small>{it.catatan}</small>}
                  {it.dibatalkan && <small className="pesanan__batal">{keteranganBatal(it.dibatalkan_peran, it.alasan_batal)}</small>}
                  {onHapusItem && p.status === "diterima" && !it.dibatalkan && (
                    <button type="button" className="tautan pesanan__hapus" onClick={() => onHapusItem(p, it)}>
                      Hapus menu
                    </button>
                  )}
                </span>
                <span className="angka">{formatRupiah(it.subtotal)}</span>
              </li>
            ))}
          </ul>
          {p.catatan && <p className="pesanan__catatan">Catatan: {p.catatan}</p>}
          {onPanggilPelayan && SUDAH_DIMASAK.includes(p.status) && (
            <p className="pesanan__bantuan teks-redup">
              {sudahDipanggil ? (
                "Pelayan sudah dipanggil ke meja ini."
              ) : (
                <>
                  Mau membatalkan menu? Sudah dimasak, jadi{" "}
                  <button type="button" className="tautan" disabled={memanggil} onClick={onPanggilPelayan}>
                    panggil pelayan
                  </button>
                </>
              )}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Alasan yang bisa dipilih pelanggan, sama dengan backend (pemesanan-publik.routes.js ALASAN_BATAL_PELANGGAN) */
const ALASAN_HAPUS_PELANGGAN = ["Salah pencet", "Tidak jadi"];

/**
 * Konfirmasi pelanggan menghapus satu menu yang belum dimasak. onKirim(alasan) boleh melempar error;
 * pesannya tampil di dialog (mis. ternyata dapur baru saja mulai memasak).
 */
export function DialogHapusMenu({ item, onKirim, onTutup }) {
  const [alasan, setAlasan] = useState(ALASAN_HAPUS_PELANGGAN[0]);
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");
  const nama = item.nama_varian === "Reguler" ? item.nama_menu : `${item.nama_menu} (${item.nama_varian})`;

  async function kirim() {
    setSedangKirim(true);
    setGalat("");
    try {
      await onKirim(alasan);
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  return (
    <Dialog
      judul={`Hapus ${nama}?`}
      keterangan="Menu ini belum dimasak, jadi bisa dihapus dan tidak masuk tagihan. Menu lain tetap dimasak."
      onTutup={onTutup}
      kaki={
        <div className="dialog__tombol">
          <button type="button" className="tombol tombol--garis tombol--besar" onClick={onTutup}>
            Kembali
          </button>
          <button type="button" className="tombol tombol--bahaya tombol--besar" onClick={() => void kirim()} disabled={sedangKirim}>
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            Hapus menu
          </button>
        </div>
      }
    >
      <div className="alasan-cepat" role="group" aria-label="Alasan">
        {ALASAN_HAPUS_PELANGGAN.map((a) => (
          <button key={a} type="button" className="pil-alasan" aria-pressed={alasan === a} onClick={() => setAlasan(a)}>
            {a}
          </button>
        ))}
      </div>
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}
    </Dialog>
  );
}
