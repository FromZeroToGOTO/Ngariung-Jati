import { useCallback, useId, useRef, useState } from "react";
import { AngkaKartu, Kosong } from "../components/DasborStaf";
import Dialog from "../components/Dialog";
import DialogBatalPesanan, { namaMenuPesanan } from "../components/DialogBatalPesanan";
import DialogKonfirmasi from "../components/DialogKonfirmasi";
import DialogMenuMeja from "../components/DialogMenuMeja";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { DialogBagiTagihan, DialogQris, DialogTunai, TampilanTagihan, TandaSimulasi } from "../components/Tagihan";
import { useToast } from "../context/ToastContext";
import { formatJamWib, formatRupiah } from "../lib/antrean";
import { ambilSemuaHalaman, api, getErrorMessage } from "../lib/api";
import { BATAS_LUNAS_LAMA_MENIT, LABEL_METODE, itemTertagih, menitSejakLunas, namaBagian } from "../lib/tagihan";
import { hariIniWib } from "../lib/tanggal";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanKasir.css";

// Layar kasir (/kasir), semua pembayaran SIMULASI:
// - GET /bills (belum lunas, paling lama di atas) -> terima per bagian: PATCH /payments/:id/pay (tunai / QRIS)
// - GET /sessions/active -> meja yang belum ditagih: POST /sessions/:id/bill (menu dari GET /orders?dining_session_id=)
//   dan meja yang sudah lunas: PATCH /sessions/:id/finish
// - GET /bills?status=lunas&tanggal=hari ini (riwayat), GET /reports/daily (unduh Excel)
// Real-time: tagihan:diminta (toast), tagihan:berubah, kunjungan:baru, kunjungan:selesai.

const TAMPIL_LUNAS = 100; // riwayat lunas yang ditampilkan; sisanya "lihat laporan harian"

const namaMeja = (k) => k.meja.map((m) => m.nomor).join(" + ");

/** "Tunai", "QRIS", atau "Tunai + QRIS" */
const metodeTagihan = (t) => [...new Set(t.bagian.filter((b) => b.status === "berhasil").map((b) => LABEL_METODE[b.metode] ?? b.metode))].join(" + ");

/** Pesan galat dari jawaban blob (unduh file): isinya tetap JSON { status, message } */
async function pesanGalatBerkas(error) {
  const data = error.response?.data;
  if (data instanceof Blob) {
    try {
      const isi = JSON.parse(await data.text());
      if (isi?.message) return isi.message;
    } catch {
      /* bukan JSON */
    }
  }
  return getErrorMessage(error);
}

function DialogLaporan({ onTutup, onSelesai }) {
  const hariIni = hariIniWib();
  const [tanggal, setTanggal] = useState(hariIni);
  const [sedang, setSedang] = useState(false);
  const [galat, setGalat] = useState("");
  const idTanggal = useId();

  async function unduh() {
    setSedang(true);
    setGalat("");
    try {
      const res = await api.get("/reports/daily", { params: { tanggal }, responseType: "blob", timeout: 60_000 });
      const url = URL.createObjectURL(res.data);
      const tautan = document.createElement("a");
      tautan.href = url;
      tautan.download = `laporan-harian-${tanggal}-SIMULASI.xlsx`;
      document.body.append(tautan);
      tautan.click();
      tautan.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onSelesai(tanggal);
    } catch (error) {
      setGalat(await pesanGalatBerkas(error));
      setSedang(false);
    }
  }

  return (
    <Dialog
      judul="Laporan harian"
      keterangan="File Excel: ringkasan, tagihan, pembayaran, dan menu terjual"
      onTutup={onTutup}
      lebar="440px"
      kaki={
        <button type="button" className="tombol tombol--utama tombol--besar tombol--penuh" onClick={() => void unduh()} disabled={sedang || !tanggal}>
          {sedang ? <span className="spinner" aria-hidden="true" /> : <Ikon nama="cetak" />}
          Unduh Excel
        </button>
      }
    >
      <div className="field">
        <label className="field__label" htmlFor={idTanggal}>
          Tanggal
        </label>
        <input id={idTanggal} type="date" value={tanggal} max={hariIni} onChange={(e) => setTanggal(e.target.value)} required />
      </div>
      <p className="catatan-simulasi">
        <Ikon nama="info" ukuran={16} />
        Setiap sheet bertanda &ldquo;LAPORAN SIMULASI&rdquo;: bukan transaksi keuangan nyata.
      </p>
      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}
    </Dialog>
  );
}

export default function HalamanKasir() {
  const { tampilkan } = useToast();
  const [data, setData] = useState(null); // { belum, lunas, jumlahLunas, diterimaHariIni, kunjungan }
  const [galat, setGalat] = useState("");
  const [bayar, setBayar] = useState(null); // { jenis: "tunai" | "qris", idTagihan, idBagian }
  const [bagi, setBagi] = useState(null); // { idKunjungan, meja, jumlahOrang, items, awal? }
  const [akanSelesai, setAkanSelesai] = useState(null); // kunjungan lunas yang akan diselesaikan
  const [sedang, setSedang] = useState(null); // "bagi-12": sedang mengambil pesanan meja itu
  const [bukaLaporan, setBukaLaporan] = useState(false);
  // Hapus menu dari tagihan yang belum dibayar (1 Des): pilih menu di meja itu, lalu isi alasan
  const [pilihMenu, setPilihMenu] = useState(null); // { idKunjungan, meja }
  const [hapusMenu, setHapusMenu] = useState(null); // { pesanan, item }
  // Meja yang tagihannya sedang dibuat dari layar ini: kabar tagihan:diminta-nya tidak perlu jadi toast
  const buatanSendiri = useRef(new Set());

  const muat = useCallback(async () => {
    try {
      // Belum lunas paling banyak satu per kunjungan aktif (jauh di bawah 100). Lunas hari ini bisa lebih dari 100
      // saat ramai: rupiah diterima dijumlah dari SEMUA tagihan (dulu hanya 100 pertama, padahal jumlahnya dari
      // meta.total), sedangkan daftarnya tetap 100 terbaru dan sisanya di laporan harian
      const [rBelum, lunas, rKunjungan] = await Promise.all([
        api.get("/bills", { params: { status: "belum_lunas", limit: 100 } }),
        ambilSemuaHalaman("/bills", { status: "lunas", tanggal: hariIniWib() }),
        api.get("/sessions/active"),
      ]);
      setData({
        belum: rBelum.data.data.items,
        lunas: lunas.items.slice(0, TAMPIL_LUNAS),
        jumlahLunas: lunas.total,
        diterimaHariIni: lunas.items.reduce((s, t) => s + t.total, 0),
        kunjungan: rKunjungan.data.data.items,
        dimuat: Date.now(), // acuan "lunas X mnt lalu"; data dimuat ulang tiap 30 detik
      });
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  const muatSebentarLagi = useMuatOtomatis(muat);
  const tersambung = useSoketStaf(
    {
      "tagihan:diminta": (isi) => {
        const meja = isi.meja.join(" + ");
        if (!buatanSendiri.current.has(meja)) tampilkan(`Meja ${meja} minta tagihan · ${formatRupiah(isi.total)}`, "info");
        muatSebentarLagi();
      },
      "tagihan:berubah": (isi) => {
        // Bagian kosong = tagihan dibuka ulang karena meja menambah pesanan: pindah ke daftar "belum ditagih"
        if (isi.status === "belum_lunas" && isi.bagian.length === 0) {
          tampilkan(`Meja ${isi.meja?.join(" + ") ?? ""} menambah pesanan · tagihan diminta lagi setelah disajikan`, "info");
        }
        muatSebentarLagi();
      },
      "kunjungan:baru": muatSebentarLagi,
      "kunjungan:selesai": muatSebentarLagi,
    },
    () => void muat(),
  );

  /** Buka dialog cara bagi: menu yang ditagih diambil dari pesanan meja itu */
  async function bukaBagi({ idKunjungan, meja, jumlahOrang, awal }) {
    setSedang(`bagi-${idKunjungan}`);
    try {
      const { data: jawaban } = await api.get("/orders", { params: { dining_session_id: idKunjungan, limit: 100 } });
      // GET /orders terbaru di atas; dibalik supaya urutannya sama dengan urutan memesan
      const items = itemTertagih([...jawaban.data.items].reverse());
      if (items.length === 0) tampilkan(`Meja ${meja} belum punya pesanan untuk ditagih`, "galat");
      else setBagi({ idKunjungan, meja, jumlahOrang, items, awal });
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      setSedang(null);
    }
  }

  async function kirimBagi(body) {
    const { idKunjungan, meja, awal } = bagi;
    buatanSendiri.current.add(meja);
    try {
      await api.post(`/sessions/${idKunjungan}/bill`, body);
    } catch (error) {
      if (error.response?.status === 409) void muat();
      throw error;
    } finally {
      setTimeout(() => buatanSendiri.current.delete(meja), 3000);
    }
    setBagi(null);
    tampilkan(awal ? `Pembagian tagihan meja ${meja} diperbarui` : `Tagihan meja ${meja} dibuat`);
    await muat();
  }

  async function terimaBayar(tagihan, bagian, body) {
    let hasil;
    try {
      ({ data: hasil } = await api.patch(`/payments/${bagian.id}/pay`, body));
    } catch (error) {
      if ([404, 409].includes(error.response?.status)) void muat();
      throw error;
    }
    setBayar(null);
    const { kembalian, tagihan: ringkas } = hasil.data;
    const teksKembalian = kembalian > 0 ? ` · kembalian ${formatRupiah(kembalian)}` : "";
    tampilkan(
      ringkas.status === "lunas"
        ? `Meja ${tagihan.meja.join(" + ")} lunas${teksKembalian}`
        : `${namaBagian(tagihan, bagian)} dibayar${teksKembalian} · sisa ${formatRupiah(ringkas.sisa)}`,
    );
    await muat();
  }

  async function kirimHapusMenu(alasan, kembalikanStok) {
    const { pesanan, item } = hapusMenu;
    await api.patch(`/orders/${pesanan.id}/items/${item.id}/cancel`, { alasan_batal: alasan, kembalikan_stok: kembalikanStok });
    tampilkan(`${namaMenuPesanan(item)} dihapus dari meja ${pesanan.meja.join(" + ")}. Tagihan diminta lagi.`);
    setHapusMenu(null);
    await muat();
  }

  async function selesaikan(k) {
    try {
      await api.patch(`/sessions/${k.id}/finish`);
      tampilkan(`Meja ${namaMeja(k)} sudah kosong`);
      setAkanSelesai(null);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      await muat();
    }
  }

  const belum = data?.belum ?? [];
  const belumDitagih = data?.kunjungan.filter((k) => k.status_tagihan === "belum_ada" && k.jumlah_pesanan > 0) ?? [];
  const siapSelesai = data?.kunjungan.filter((k) => k.status_tagihan === "lunas") ?? [];
  const sisaTotal = belum.reduce((s, t) => s + t.sisa, 0);
  const diterimaHariIni = data?.diterimaHariIni ?? 0;

  // Dialog bayar memegang id: kalau bagian itu keburu dibayar di meja (QRIS pelanggan), dialognya tertutup sendiri
  const tagihanBayar = bayar && belum.find((t) => t.id === bayar.idTagihan);
  const bagianBayar = tagihanBayar?.bagian.find((b) => b.id === bayar.idBagian && b.status === "menunggu");

  return (
    <KerangkaStaf
      judul="Kasir"
      keterangan={
        <>
          <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>{tersambung ? "Tersambung" : "Menyambungkan"}</span>
          <TandaSimulasi />
        </>
      }
      aksi={
        <button type="button" className="tombol tombol--garis" onClick={() => setBukaLaporan(true)}>
          <Ikon nama="cetak" />
          Laporan harian
        </button>
      }
    >
      {galat && (
        <div className="pesan-error dasbor__galat" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
          <button type="button" className="tautan" onClick={() => void muat()}>
            Coba lagi
          </button>
        </div>
      )}

      <div className="ringkasan">
        <AngkaKartu label="Menunggu bayar" nilai={data && belum.length} sub={data ? `sisa ${formatRupiah(sisaTotal)}` : ""} perhatian={belum.length > 0} />
        <AngkaKartu label="Belum ditagih" nilai={data && belumDitagih.length} sub="meja dengan pesanan" />
        <AngkaKartu label="Lunas hari ini" nilai={data?.jumlahLunas} sub={data ? formatRupiah(diterimaHariIni) : ""} />
      </div>

      <div className="kasir">
        <section className="kasir__utama" aria-labelledby="judul-menunggu">
          <div className="bagian__kepala">
            <h2 id="judul-menunggu">
              Menunggu pembayaran <span className="bagian__hitung">{data ? belum.length : ""}</span>
            </h2>
            <p className="teks-redup">Paling lama di atas</p>
          </div>
          {data === null ? (
            <span className="kerangka-muat" style={{ height: 220, borderRadius: 20 }} />
          ) : belum.length === 0 ? (
            <Kosong judul="Tidak ada tagihan yang menunggu">Tagihan muncul di sini begitu pelanggan atau waiters memintanya</Kosong>
          ) : (
            <div className="kasir__tagihan">
              {belum.map((t) => (
                <TampilanTagihan
                  key={t.id}
                  tagihan={t}
                  aksiBagian={(b) => (
                    <div className="bagian-bayar__aksi">
                      <button type="button" className="tombol tombol--utama" onClick={() => setBayar({ jenis: "tunai", idTagihan: t.id, idBagian: b.id })}>
                        Tunai
                      </button>
                      <button type="button" className="tombol tombol--garis" onClick={() => setBayar({ jenis: "qris", idTagihan: t.id, idBagian: b.id })}>
                        <Ikon nama="qr" />
                        QRIS
                      </button>
                    </div>
                  )}
                  kaki={
                    t.terbayar === 0 && (
                      <div className="kasir__tautan">
                        <button
                          type="button"
                          className="tautan kasir__ubah"
                          disabled={sedang === `bagi-${t.dining_session_id}`}
                          onClick={() =>
                            void bukaBagi({
                              idKunjungan: t.dining_session_id,
                              meja: t.meja.join(" + "),
                              jumlahOrang: data.kunjungan.find((k) => k.id === t.dining_session_id)?.jumlah_orang,
                              awal: t,
                            })
                          }
                        >
                          {sedang === `bagi-${t.dining_session_id}` && <span className="spinner" aria-hidden="true" />}
                          Ubah pembagian
                        </button>
                        <button
                          type="button"
                          className="tautan kasir__ubah"
                          onClick={() => setPilihMenu({ idKunjungan: t.dining_session_id, meja: t.meja.join(" + ") })}
                        >
                          Hapus menu
                        </button>
                      </div>
                    )
                  }
                />
              ))}
            </div>
          )}
        </section>

        <div className="kasir__samping">
          <section aria-labelledby="judul-belum-ditagih">
            <div className="bagian__kepala">
              <h2 id="judul-belum-ditagih">
                Belum ditagih <span className="bagian__hitung">{data ? belumDitagih.length : ""}</span>
              </h2>
              <p className="teks-redup">Buat tagihan kalau tamu bayar di kasir</p>
            </div>
            {data === null ? null : belumDitagih.length === 0 ? (
              <Kosong judul="Semua meja dengan pesanan sudah ditagih" />
            ) : (
              <ul className="daftar-kasir">
                {belumDitagih.map((k) => {
                  const menunggu = k.pesanan_belum_disajikan > 0;
                  return (
                    <li key={k.id} className="kartu meja-kasir">
                      <div className="meja-kasir__isi">
                        <p className="meja-kasir__nomor">{namaMeja(k)}</p>
                        <p className="teks-redup angka">
                          {k.jumlah_orang} orang · {k.jumlah_pesanan} pesanan · duduk {k.durasi_menit} mnt
                        </p>
                        {menunggu && <p className="meja-kasir__tunggu angka">{k.pesanan_belum_disajikan} pesanan belum disajikan</p>}
                        <button
                          type="button"
                          className="tautan kasir__ubah"
                          onClick={() => setPilihMenu({ idKunjungan: k.id, meja: namaMeja(k) })}
                        >
                          Hapus menu
                        </button>
                      </div>
                      <button
                        type="button"
                        className="tombol tombol--utama"
                        disabled={menunggu || sedang === `bagi-${k.id}`}
                        onClick={() => void bukaBagi({ idKunjungan: k.id, meja: namaMeja(k), jumlahOrang: k.jumlah_orang })}
                      >
                        {sedang === `bagi-${k.id}` && <span className="spinner" aria-hidden="true" />}
                        Buat tagihan
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {siapSelesai.length > 0 && (
            <section aria-labelledby="judul-siap-selesai">
              <div className="bagian__kepala">
                <h2 id="judul-siap-selesai">
                  Lunas, meja masih terisi <span className="bagian__hitung">{siapSelesai.length}</span>
                </h2>
                <p className="teks-redup">Kosongkan saat tamu pulang</p>
              </div>
              <ul className="daftar-kasir">
                {siapSelesai.map((k) => {
                  const menitLunas = menitSejakLunas(k.waktu_lunas, data.dimuat);
                  const lama = menitLunas !== null && menitLunas >= BATAS_LUNAS_LAMA_MENIT;
                  return (
                    <li key={k.id} className={`kartu meja-kasir ${lama ? "meja-kasir--lunas-lama" : "meja-kasir--lunas"}`}>
                      <div className="meja-kasir__isi">
                        <p className="meja-kasir__nomor">{namaMeja(k)}</p>
                        <p className="teks-redup angka">
                          {k.jumlah_orang} orang · duduk {k.durasi_menit} mnt
                          {menitLunas !== null && ` · lunas ${menitLunas} mnt lalu`}
                        </p>
                        {lama && <p className="meja-kasir__tunggu">Tamu sudah pulang? Tekan Kosongkan meja supaya meja bisa dipakai lagi</p>}
                      </div>
                      <button type="button" className="tombol tombol--garis" onClick={() => setAkanSelesai(k)}>
                        <Ikon nama="centang" />
                        Kosongkan meja
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section aria-labelledby="judul-riwayat">
            <div className="bagian__kepala">
              <h2 id="judul-riwayat">
                Lunas hari ini <span className="bagian__hitung">{data?.jumlahLunas ?? ""}</span>
              </h2>
              <p className="teks-redup">Terbaru di atas</p>
            </div>
            {data === null ? null : data.lunas.length === 0 ? (
              <Kosong judul="Belum ada tagihan lunas hari ini" />
            ) : (
              <ul className="kartu riwayat-kasir">
                {data.lunas.map((t) => (
                  <li key={t.id}>
                    <div>
                      <p className="riwayat-kasir__meja">{t.meja.join(" + ")}</p>
                      <p className="teks-redup angka">
                        {t.nomor} · {metodeTagihan(t)}
                      </p>
                    </div>
                    <div className="riwayat-kasir__kanan">
                      <p className="angka">{formatRupiah(t.total)}</p>
                      <p className="teks-redup angka">{t.waktu_lunas && formatJamWib(t.waktu_lunas)}</p>
                    </div>
                  </li>
                ))}
                {data.jumlahLunas > data.lunas.length && (
                  <li className="teks-redup">dan {data.jumlahLunas - data.lunas.length} lainnya, lihat laporan harian</li>
                )}
              </ul>
            )}
          </section>
        </div>
      </div>

      {bagianBayar && bayar.jenis === "tunai" && (
        <DialogTunai
          tagihan={tagihanBayar}
          bagian={bagianBayar}
          onBayar={(uang) => terimaBayar(tagihanBayar, bagianBayar, { metode: "tunai_kasir", uang_diterima: uang })}
          onTutup={() => setBayar(null)}
        />
      )}
      {bagianBayar && bayar.jenis === "qris" && (
        <DialogQris
          tagihan={tagihanBayar}
          bagian={bagianBayar}
          labelKonfirmasi="Pembayaran QRIS diterima (simulasi)"
          onKonfirmasi={() => terimaBayar(tagihanBayar, bagianBayar, { metode: "qris_simulasi" })}
          onTutup={() => setBayar(null)}
        />
      )}

      {bagi && (
        <DialogBagiTagihan
          judul={bagi.awal ? `Ubah pembagian meja ${bagi.meja}` : `Tagihan meja ${bagi.meja}`}
          items={bagi.items}
          jumlahOrang={bagi.jumlahOrang}
          awal={bagi.awal}
          onKirim={kirimBagi}
          onTutup={() => setBagi(null)}
        />
      )}

      {akanSelesai && (
        <DialogKonfirmasi
          judul={`Kosongkan meja ${namaMeja(akanSelesai)}?`}
          pesan="Tagihan sudah lunas. Meja langsung kosong dan bisa dipakai tamu berikutnya, dan HP tamu tidak bisa memesan lagi."
          labelSetuju="Kosongkan meja"
          onSetuju={() => selesaikan(akanSelesai)}
          onTutup={() => setAkanSelesai(null)}
        />
      )}

      {pilihMenu && (
        <DialogMenuMeja
          idKunjungan={pilihMenu.idKunjungan}
          meja={pilihMenu.meja}
          onPilih={(pesanan, item) => {
            setPilihMenu(null);
            setHapusMenu({ pesanan, item });
          }}
          onTutup={() => setPilihMenu(null)}
        />
      )}

      {hapusMenu && (
        <DialogBatalPesanan
          meja={hapusMenu.pesanan.meja}
          item={hapusMenu.item}
          onKirim={kirimHapusMenu}
          onTutup={() => setHapusMenu(null)}
        />
      )}

      {bukaLaporan && (
        <DialogLaporan
          onTutup={() => setBukaLaporan(false)}
          onSelesai={(tanggal) => {
            setBukaLaporan(false);
            tampilkan(`Laporan ${tanggal} diunduh`);
          }}
        />
      )}
    </KerangkaStaf>
  );
}
