import { useId, useMemo, useState } from "react";
import { formatJamWib, formatRupiah } from "../lib/antrean";
import { getErrorMessage } from "../lib/api";
import { hitungPajak, usePajakPersen } from "../lib/pajak";
import { LABEL_CARA_BAGI, LABEL_METODE, namaBagian, namaItem, teksPenghapus } from "../lib/tagihan";
import Dialog from "./Dialog";
import Ikon from "./Ikon";
import InputAngka from "./InputAngka";
import "./Tagihan.css";

// Tampilan tagihan SIMULASI, dipakai HP pelanggan dan kasir:
// pilih cara bagi, tagihan + bagian, QRIS simulasi, dan terima tunai di kasir.

/** Tanda "SIMULASI" yang wajib ada di setiap layar pembayaran */
export function TandaSimulasi() {
  return (
    <span className="tanda-simulasi" title="Tanpa uang sungguhan, tidak terhubung ke bank atau penyedia QRIS">
      SIMULASI
    </span>
  );
}

/**
 * Pengatur angka kecil: porsi per orang, jumlah orang bagi rata.
 * bisaKetik: angkanya bisa diketik langsung (jumlah orang bagi rata, sampai 30), bukan hanya - / +.
 */
function PengaturPorsi({ nilai, min = 0, maks, label, onUbah, bisaKetik = false }) {
  return (
    <div className={"porsi" + (bisaKetik ? " porsi--ketik" : "")} role="group" aria-label={label}>
      <button type="button" onClick={() => onUbah(nilai - 1)} disabled={nilai <= min} aria-label={`Kurangi ${label}`}>
        <Ikon nama="kurang" ukuran={14} />
      </button>
      {bisaKetik ? (
        <InputAngka nilai={nilai} min={min} maks={maks} onUbah={onUbah} label={`${label}, ketik angkanya`} />
      ) : (
        <output className="angka" aria-live="polite">
          {nilai}
        </output>
      )}
      <button type="button" onClick={() => onUbah(nilai + 1)} disabled={nilai >= maks} aria-label={`Tambah ${label}`}>
        <Ikon nama="tambah" ukuran={14} />
      </button>
    </div>
  );
}

/** Isi awal dialog bagi: dari tagihan yang sudah ada (atur ulang) atau bawaan */
function pembagianAwal(awal, items, bawaanOrang) {
  const hasil = {
    cara: awal?.metode_split ?? "tidak_dibagi",
    jumlahBagian: awal?.metode_split === "bagi_rata" ? awal.jumlah_bagian : bawaanOrang,
    orang: Array.from({ length: Math.min(bawaanOrang, 6) }, () => ""),
    porsi: {}, // `${idItem}|${indeksOrang}` -> jumlah
  };
  if (awal?.metode_split === "per_item") {
    const ada = new Set(items.map((i) => i.id));
    hasil.orang = awal.bagian.map((b) => b.nama_pembayar ?? "");
    awal.bagian.forEach((b, o) => {
      for (const r of b.rincian ?? []) if (ada.has(r.order_item_id)) hasil.porsi[`${r.order_item_id}|${o}`] = r.jumlah;
    });
  }
  return hasil;
}

/**
 * Pilih cara bagi lalu buat tagihan (atau atur ulang pembagian bila `awal` = tagihan lama).
 * items = itemTertagih(...). onKirim(body) mengirim ke backend; error-nya tampil di dialog.
 */
export function DialogBagiTagihan({ judul = "Minta tagihan", items, jumlahOrang = 2, awal, onKirim, onTutup }) {
  // Pratinjau saja: angka akhir (termasuk pajak) dihitung backend dengan aturan yang sama
  const subtotal = items.reduce((s, i) => s + i.harga_satuan * i.jumlah, 0);
  const pajakPersen = usePajakPersen() ?? awal?.pajak_persen ?? 0;
  const pajak = hitungPajak(subtotal, pajakPersen);
  const total = subtotal + pajak;
  const [mula] = useState(() => pembagianAwal(awal, items, Math.min(30, Math.max(2, jumlahOrang || 2))));
  const [cara, setCara] = useState(mula.cara);
  const [jumlahBagian, setJumlahBagian] = useState(mula.jumlahBagian);
  const [orang, setOrang] = useState(mula.orang);
  const [porsi, setPorsi] = useState(mula.porsi);
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState(null);

  const ambilPorsi = (idItem, o) => porsi[`${idItem}|${o}`] ?? 0;
  const sisaItem = (i) => i.jumlah - orang.reduce((s, _, o) => s + ambilPorsi(i.id, o), 0);
  const subtotalOrang = (o) => items.reduce((s, i) => s + ambilPorsi(i.id, o) * i.harga_satuan, 0);
  // Menu orang ini + pajaknya (dibulatkan ke bawah; sisa pembulatan Rp1-an ditambahkan backend ke orang pertama)
  const bayarOrang = (o) => subtotalOrang(o) + Math.floor((subtotalOrang(o) * pajakPersen) / 100);
  const sisaTotal = items.reduce((s, i) => s + sisaItem(i), 0);
  const orangTanpaMenu = orang.findIndex((_, o) => subtotalOrang(o) === 0);
  const namaOrang = (o) => orang[o].trim() || `Orang ${o + 1}`;

  const dasarRata = Math.floor(total / jumlahBagian);
  const sisaRata = total - dasarRata * jumlahBagian;
  const rataTerlaluKecil = total < jumlahBagian;

  let alasanTidakSiap = null;
  if (cara === "bagi_rata" && rataTerlaluKecil) alasanTidakSiap = "Total terlalu kecil untuk dibagi sebanyak itu";
  else if (cara === "per_item" && sisaTotal > 0) alasanTidakSiap = `${sisaTotal} porsi belum dibagi`;
  else if (cara === "per_item" && orangTanpaMenu >= 0) alasanTidakSiap = `${namaOrang(orangTanpaMenu)} belum mendapat menu`;

  function ubahPorsi(i, o, n) {
    const batas = ambilPorsi(i.id, o) + sisaItem(i);
    setPorsi((lama) => ({ ...lama, [`${i.id}|${o}`]: Math.max(0, Math.min(n, batas)) }));
  }

  function hapusOrang(o) {
    setOrang((lama) => lama.filter((_, x) => x !== o));
    // Porsi orang sesudahnya bergeser satu posisi ke depan
    setPorsi((lama) => {
      const baru = {};
      for (const [kunci, n] of Object.entries(lama)) {
        const [idItem, x] = kunci.split("|").map(Number);
        if (x !== o) baru[`${idItem}|${x > o ? x - 1 : x}`] = n;
      }
      return baru;
    });
  }

  async function kirim() {
    setSedangKirim(true);
    setGalat(null);
    let body = { metode_split: cara };
    if (cara === "bagi_rata") body = { ...body, jumlah_bagian: jumlahBagian };
    if (cara === "per_item") {
      body = {
        ...body,
        bagian: orang.map((nama, o) => ({
          nama_pembayar: nama.trim() || null,
          items: items.filter((i) => ambilPorsi(i.id, o) > 0).map((i) => ({ order_item_id: i.id, jumlah: ambilPorsi(i.id, o) })),
        })),
      };
    }
    try {
      await onKirim(body);
    } catch (error) {
      const errors = error.response?.data?.errors;
      setGalat({ pesan: getErrorMessage(error), rincian: Array.isArray(errors) ? errors.map((e) => e.message) : [] });
      setSedangKirim(false);
    }
  }

  return (
    <Dialog
      judul={judul}
      keterangan={`Total ${formatRupiah(total)} · pembayaran simulasi`}
      onTutup={onTutup}
      lebar="600px"
      kaki={
        <>
          {alasanTidakSiap && <p className="bagi__catatan">{alasanTidakSiap}</p>}
          <button
            type="button"
            className="tombol tombol--utama tombol--besar tombol--penuh"
            disabled={Boolean(alasanTidakSiap) || sedangKirim}
            onClick={() => void kirim()}
          >
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            {sedangKirim ? "Menyimpan" : awal ? "Simpan pembagian" : "Buat tagihan"}
          </button>
        </>
      }
    >
      {galat && (
        <div className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <div>
            <p>{galat.pesan}</p>
            {galat.rincian.length > 0 && (
              <ul className="bagi__rincian-galat">
                {galat.rincian.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {pajak > 0 && (
        <p className="bagi__ringkasan angka">
          <span>Subtotal {formatRupiah(subtotal)}</span>
          <span>Pajak {pajakPersen}% {formatRupiah(pajak)}</span>
          <strong>Total {formatRupiah(total)}</strong>
        </p>
      )}

      <div className="bagi__pilihan" role="radiogroup" aria-label="Cara bayar">
        {Object.entries(LABEL_CARA_BAGI).map(([kunci, label]) => (
          <button key={kunci} type="button" role="radio" aria-checked={cara === kunci} className="bagi__opsi" onClick={() => setCara(kunci)}>
            {label}
          </button>
        ))}
      </div>

      {cara === "tidak_dibagi" && <p className="teks-redup">Satu orang membayar seluruh tagihan {formatRupiah(total)}.</p>}

      {cara === "bagi_rata" && (
        <div className="bagi__rata">
          <div className="bagi__baris">
            <span className="field__label">Dibagi untuk berapa orang</span>
            <PengaturPorsi bisaKetik nilai={jumlahBagian} min={2} maks={30} label="jumlah orang" onUbah={(n) => setJumlahBagian(Math.max(2, Math.min(30, n)))} />
          </div>
          {!rataTerlaluKecil && (
            <p className="bagi__pratinjau angka">
              {sisaRata > 0
                ? `Orang 1 membayar ${formatRupiah(dasarRata + sisaRata)}, ${jumlahBagian - 1} orang lainnya masing-masing ${formatRupiah(dasarRata)}`
                : `Masing-masing ${formatRupiah(dasarRata)}`}
            </p>
          )}
        </div>
      )}

      {cara === "per_item" && (
        <div className="bagi__per-item">
          <div className="bagi__orang">
            <p className="field__label">Siapa saja yang membayar</p>
            {pajak > 0 && <p className="teks-redup bagi__catatan-pajak">Jumlah tiap orang sudah termasuk pajak {pajakPersen}% dari menunya.</p>}
            {orang.map((nama, o) => (
              <div key={o} className="bagi__orang-baris">
                <input
                  value={nama}
                  onChange={(e) => setOrang((lama) => lama.map((x, y) => (y === o ? e.target.value : x)))}
                  placeholder={`Orang ${o + 1}`}
                  maxLength={100}
                  aria-label={`Nama orang ${o + 1}`}
                  autoComplete="off"
                />
                <span className="angka bagi__subtotal">{formatRupiah(bayarOrang(o))}</span>
                {orang.length > 2 ? (
                  <button type="button" className="tombol tombol--hantu tombol--ikon" onClick={() => hapusOrang(o)} aria-label={`Hapus ${namaOrang(o)}`}>
                    <Ikon nama="silang" ukuran={16} />
                  </button>
                ) : (
                  <span aria-hidden="true" />
                )}
              </div>
            ))}
            {orang.length < 30 && (
              <button type="button" className="tautan" onClick={() => setOrang((lama) => [...lama, ""])}>
                <Ikon nama="tambah" ukuran={16} />
                Tambah orang
              </button>
            )}
          </div>

          <ul className="bagi__menu">
            {items.map((i) => {
              const sisa = sisaItem(i);
              return (
                <li key={i.id} className="bagi__menu-item">
                  <p className="bagi__menu-kepala">
                    <span>
                      <strong>{i.nama}</strong> <span className="teks-redup angka">× {i.jumlah}</span>
                    </span>
                    <span className={"tag" + (sisa === 0 ? " tag--terbagi" : "")}>{sisa === 0 ? "Terbagi" : `Sisa ${sisa}`}</span>
                  </p>
                  <div className="bagi__menu-orang">
                    {orang.map((_, o) => (
                      <div key={o} className="bagi__menu-porsi">
                        <span>{namaOrang(o)}</span>
                        <PengaturPorsi
                          nilai={ambilPorsi(i.id, o)}
                          maks={ambilPorsi(i.id, o) + sisa}
                          label={`porsi ${i.nama} untuk ${namaOrang(o)}`}
                          onUbah={(n) => ubahPorsi(i, o, n)}
                        />
                      </div>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Dialog>
  );
}

const LABEL_STATUS_BAGIAN = { menunggu: "Belum dibayar", menunggu_konfirmasi: "Menunggu konfirmasi kasir", berhasil: "Dibayar" };

/**
 * Tagihan dengan bagian-bagiannya. `rincian` (struk) opsional.
 * aksiBagian(bagian) = tombol untuk bagian yang belum dibayar (QRIS di meja, atau Tunai/QRIS di kasir).
 * aksiKonfirmasi(bagian) = tombol untuk bagian yang tamunya sudah lapor bayar QRIS (kasir: konfirmasi / tolak).
 */
export function TampilanTagihan({ tagihan, rincian, aksiBagian, aksiKonfirmasi, kaki }) {
  const lunas = tagihan.status === "lunas";
  const persen = tagihan.total ? Math.round((tagihan.terbayar / tagihan.total) * 100) : 0;
  return (
    <article className={"kartu tagihan" + (lunas ? " tagihan--lunas" : "")} aria-label={`Tagihan ${tagihan.nomor}`}>
      <header className="tagihan__kepala">
        <div>
          {tagihan.meja?.length > 0 && <p className="tagihan__meja">Meja {tagihan.meja.join(" + ")}</p>}
          {/* Dua kelompok yang tidak terpotong: di HP baris kedua dimulai dari cara bagi */}
          <p className="tagihan__meta teks-redup angka">
            <span>{tagihan.nomor} ·</span>{" "}
            <span>
              {LABEL_CARA_BAGI[tagihan.metode_split]} · {formatJamWib(tagihan.waktu_dibuat)}
            </span>
          </p>
        </div>
        <TandaSimulasi />
      </header>

      {rincian?.length > 0 && (
        <ul className="tagihan__struk">
          {rincian.map((r) => (
            <li key={`${r.nama_menu}|${r.nama_varian}|${r.harga_satuan}`}>
              <span className="angka">{r.jumlah}×</span>
              <span>{namaItem(r)}</span>
              <span className="angka">{formatRupiah(r.subtotal)}</span>
            </li>
          ))}
        </ul>
      )}

      {tagihan.menu_dihapus?.length > 0 && (
        <div className="tagihan__dihapus">
          <p className="tagihan__dihapus-judul teks-redup">Tidak ditagih</p>
          <ul>
            {tagihan.menu_dihapus.map((m, i) => (
              <li key={i}>
                <span className="angka tagihan__coret">{m.jumlah}×</span>
                <span>
                  <span className="tagihan__coret">{namaItem(m)}</span>
                  <small>
                    {teksPenghapus(m.dibatalkan_peran)}
                    {m.alasan_batal ? ` · ${m.alasan_batal}` : ""}
                  </small>
                </span>
                <span className="angka tagihan__coret">{formatRupiah(m.subtotal)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="tagihan__total">
        {tagihan.pajak > 0 && (
          <>
            <p className="tagihan__baris-rinci">
              <span>Subtotal</span>
              <span className="angka">{formatRupiah(tagihan.subtotal)}</span>
            </p>
            <p className="tagihan__baris-rinci">
              <span>Pajak {tagihan.pajak_persen}%</span>
              <span className="angka">{formatRupiah(tagihan.pajak)}</span>
            </p>
          </>
        )}
        <p className="tagihan__baris-total">
          <span>Total</span>
          <strong className="angka">{formatRupiah(tagihan.total)}</strong>
        </p>
        <div className="tagihan__progres" role="progressbar" aria-label="Sudah dibayar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={persen}>
          <span style={{ transform: `scaleX(${persen / 100})` }} />
        </div>
        <p className="teks-redup angka">
          {lunas
            ? `Lunas${tagihan.waktu_lunas ? ` pukul ${formatJamWib(tagihan.waktu_lunas)}` : ""}`
            : `Dibayar ${formatRupiah(tagihan.terbayar)} · sisa ${formatRupiah(tagihan.sisa)}`}
        </p>
      </div>

      <ul className="tagihan__bagian">
        {tagihan.bagian.map((b) => (
          <li key={b.id} className={`bagian-bayar bagian-bayar--${b.status}`}>
            <div className="bagian-bayar__isi">
              <p className="bagian-bayar__nama">
                {namaBagian(tagihan, b)}
                <span className="angka"> · {formatRupiah(b.jumlah)}</span>
              </p>
              {b.rincian?.length > 0 && (
                <p className="bagian-bayar__menu teks-redup">
                  {b.rincian.map((r) => `${r.jumlah}× ${namaItem(r)}`).join(", ")}
                  {b.pajak > 0 && <span className="angka"> · termasuk pajak {formatRupiah(b.pajak)}</span>}
                </p>
              )}
              <p className="bagian-bayar__status">
                {b.status === "berhasil" ? (
                  <>
                    <Ikon nama="centang" ukuran={14} />
                    <span className="angka">
                      {LABEL_METODE[b.metode] ?? b.metode} di {b.lokasi} · {formatJamWib(b.waktu_bayar)}
                    </span>
                  </>
                ) : b.status === "menunggu_konfirmasi" ? (
                  <span className="angka">
                    {LABEL_STATUS_BAGIAN[b.status]} · lapor bayar QRIS {formatJamWib(b.waktu_klaim)}
                  </span>
                ) : (
                  (LABEL_STATUS_BAGIAN[b.status] ?? b.status)
                )}
              </p>
            </div>
            {b.status === "menunggu" && aksiBagian?.(b)}
            {b.status === "menunggu_konfirmasi" && aksiKonfirmasi?.(b)}
          </li>
        ))}
      </ul>
      {kaki}
    </article>
  );
}

/**
 * QRIS statis warung (gambar di web/public/qris.png). QR-nya tidak membawa nominal, jadi pembayar mengetik
 * sendiri jumlahnya. Di meja: tamu lapor sudah bayar, kasir mengonfirmasi. Di kasir: kasir melihat uang masuk.
 */
export function DialogQris({ tagihan, bagian, labelKonfirmasi = "Saya sudah bayar", catatan, onKonfirmasi, onTutup }) {
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");
  const [gambarGagal, setGambarGagal] = useState(false);

  async function konfirmasi() {
    setSedangKirim(true);
    setGalat("");
    try {
      await onKonfirmasi();
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  return (
    <Dialog
      judul="Bayar dengan QRIS"
      keterangan={`${tagihan.nomor} · ${namaBagian(tagihan, bagian)}`}
      onTutup={onTutup}
      kaki={
        <button type="button" className="tombol tombol--utama tombol--besar tombol--penuh" onClick={() => void konfirmasi()} disabled={sedangKirim}>
          {sedangKirim && <span className="spinner" aria-hidden="true" />}
          {labelKonfirmasi}
        </button>
      }
    >
      <div className="qris">
        <p className="qris__label">Jumlah yang harus dibayar</p>
        <p className="qris__jumlah angka">{formatRupiah(bagian.jumlah)}</p>
        <div className="qris__bingkai">
          {gambarGagal ? (
            <p className="teks-redup">QRIS tidak bisa ditampilkan. Silakan bayar di kasir.</p>
          ) : (
            <img src="/qris.png" alt="QRIS Warung Pengkolan Jati 2" onError={() => setGambarGagal(true)} />
          )}
        </div>
        <ol className="qris__langkah">
          <li>Scan QRIS di atas dengan GoPay, OVO, DANA, atau m-banking.</li>
          <li>
            Ketik nominal <strong className="angka">{formatRupiah(bagian.jumlah)}</strong> persis, lalu bayar.
          </li>
          <li>{catatan ?? 'Tekan "Saya sudah bayar". Kasir akan memeriksa uang masuk dan mengonfirmasi.'}</li>
        </ol>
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

/** Pecahan uang cepat yang tidak kurang dari jumlah: uang pas, lalu dibulatkan ke 10rb, 50rb, 100rb */
const pilihanUang = (jumlah) => [...new Set([jumlah, ...[10_000, 50_000, 100_000].map((p) => Math.ceil(jumlah / p) * p)])];

/** Kasir menerima tunai: uang diterima -> kembalian (tidak disimpan) */
export function DialogTunai({ tagihan, bagian, onBayar, onTutup }) {
  const [uang, setUang] = useState(String(bagian.jumlah));
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");
  const idUang = useId();
  const angka = Number(uang.replace(/\D/g, "")) || 0;
  const kembalian = angka - bagian.jumlah;
  const pilihan = useMemo(() => pilihanUang(bagian.jumlah), [bagian.jumlah]);

  async function bayar() {
    setSedangKirim(true);
    setGalat("");
    try {
      await onBayar(angka);
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  return (
    <Dialog
      judul="Terima tunai"
      keterangan={`${tagihan.nomor} · ${namaBagian(tagihan, bagian)}`}
      onTutup={onTutup}
      kaki={
        <>
          <p className="tunai__kembalian">
            <span>Kembalian</span>
            <strong className="angka">{kembalian >= 0 ? formatRupiah(kembalian) : "–"}</strong>
          </p>
          <button
            type="button"
            className="tombol tombol--utama tombol--besar tombol--penuh"
            onClick={() => void bayar()}
            disabled={kembalian < 0 || sedangKirim}
          >
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            Terima {formatRupiah(bagian.jumlah)}
          </button>
        </>
      }
    >
      <p className="tunai__tagihan angka">{formatRupiah(bagian.jumlah)}</p>
      <div className="field">
        <label className="field__label" htmlFor={idUang}>
          Uang diterima
        </label>
        <input
          id={idUang}
          inputMode="numeric"
          value={uang}
          onChange={(e) => setUang(e.target.value)}
          aria-invalid={kembalian < 0}
          autoComplete="off"
        />
        {kembalian < 0 && <p className="field__error">Kurang {formatRupiah(-kembalian)}</p>}
      </div>
      <div className="uang-cepat" role="group" aria-label="Uang cepat">
        {pilihan.map((n, i) => (
          <button key={n} type="button" className="uang-cepat__pil angka" aria-pressed={angka === n} onClick={() => setUang(String(n))}>
            {i === 0 ? "Uang pas" : formatRupiah(n)}
          </button>
        ))}
      </div>
      <p className="teks-redup">Simulasi: uang diterima hanya untuk menghitung kembalian, tidak ada transaksi sungguhan.</p>
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}
    </Dialog>
  );
}
