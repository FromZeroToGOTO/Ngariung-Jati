import { useCallback, useEffect, useRef, useState } from "react";
import { Kosong } from "../components/DasborStaf";
import Dialog from "../components/Dialog";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanDapur.css";

// Kitchen Display (FR-KDS-01..04), laptop dapur: GET /kitchen/orders.
// Aksi: PATCH /orders/:id/status (dimasak, siap_saji), batal pesanan / batal per menu.
// Real-time: pesanan:baru (bunyi + sorot), pesanan:status, pesanan:item_batal -> data diambil ulang.
// Lama di dapur dan penanda terlambat dihitung ulang di browser tiap 30 detik, tanpa menunggu server.

const KOLOM = [
  { status: "diterima", judul: "Diterima", kosong: "Belum ada pesanan baru" },
  { status: "dimasak", judul: "Dimasak", kosong: "Tidak ada yang sedang dimasak" },
  { status: "siap_saji", judul: "Siap saji", kosong: "Belum ada yang menunggu diantar" },
];
const ALASAN_CEPAT = ["Habis", "Pelanggan tidak jadi", "Salah pesan"];
const SOROT_MS = 6000;

const menitSejak = (waktu, sekarang) => Math.max(0, Math.floor((sekarang - new Date(waktu).getTime()) / 60_000));
const namaMenu = (i) => (i.nama_varian === "Reguler" ? i.nama_menu : `${i.nama_menu} (${i.nama_varian})`);

/** Dua nada pendek lewat Web Audio (tanpa file suara). Browser hanya mengizinkan setelah staf mengeklik */
function bunyikan(konteks) {
  if (!konteks) return;
  const mulai = konteks.currentTime;
  for (const [i, frek] of [880, 1175].entries()) {
    const osc = konteks.createOscillator();
    const gain = konteks.createGain();
    osc.frequency.value = frek;
    gain.gain.setValueAtTime(0.0001, mulai + i * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.25, mulai + i * 0.18 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, mulai + i * 0.18 + 0.16);
    osc.connect(gain).connect(konteks.destination);
    osc.start(mulai + i * 0.18);
    osc.stop(mulai + i * 0.18 + 0.17);
  }
}

export default function HalamanDapur() {
  const { tampilkan } = useToast();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [kolomHp, setKolomHp] = useState("diterima");
  const [sedang, setSedang] = useState(null); // id pesanan yang sedang diproses
  const [batal, setBatal] = useState(null); // { pesanan, item? }
  const [baru, setBaru] = useState(() => new Set());
  const [bunyi, setBunyi] = useState(false);
  const audio = useRef(null);
  const jedaSorot = useRef(null);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/kitchen/orders");
      setData(res.data);
      setSekarang(Date.now());
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  const muatSebentarLagi = useMuatOtomatis(muat);
  const tersambung = useSoketStaf(
    {
      "pesanan:baru": (kartu) => {
        if (bunyi) bunyikan(audio.current);
        setBaru((lama) => new Set(lama).add(kartu.id));
        clearTimeout(jedaSorot.current);
        jedaSorot.current = setTimeout(() => setBaru(new Set()), SOROT_MS);
        muatSebentarLagi();
      },
      "pesanan:status": muatSebentarLagi,
      "pesanan:item_batal": muatSebentarLagi,
    },
    () => void muat(),
  );

  useEffect(() => {
    const sorot = jedaSorot;
    const pewaktu = setInterval(() => setSekarang(Date.now()), 30_000);
    return () => {
      clearInterval(pewaktu);
      clearTimeout(sorot.current);
    };
  }, []);

  // Jumlah pesanan baru di judul tab, supaya terlihat walau layar lain sedang dibuka
  const jumlahDiterima = data?.diterima.length ?? 0;
  useEffect(() => {
    const asli = document.title;
    if (jumlahDiterima > 0) document.title = `(${jumlahDiterima}) Kitchen Display`;
    return () => {
      document.title = asli;
    };
  }, [jumlahDiterima]);

  function nyalakanBunyi() {
    if (bunyi) {
      setBunyi(false);
      return;
    }
    const Konteks = window.AudioContext ?? window.webkitAudioContext;
    if (!Konteks) return;
    audio.current ??= new Konteks();
    void audio.current.resume();
    bunyikan(audio.current);
    setBunyi(true);
  }

  async function ubahStatus(pesanan, status, pesanSukses) {
    setSedang(pesanan.id);
    try {
      await api.patch(`/orders/${pesanan.id}/status`, { status });
      tampilkan(pesanSukses);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      await muat();
      setSedang(null);
    }
  }

  async function kirimBatal(alasan) {
    const { pesanan, item } = batal;
    const url = item ? `/orders/${pesanan.id}/items/${item.id}/cancel` : `/orders/${pesanan.id}/cancel`;
    await api.patch(url, { alasan_batal: alasan });
    tampilkan(item ? `${namaMenu(item)} dibatalkan, waiters akan memberi tahu meja` : `Pesanan meja ${pesanan.meja.join(" + ")} dibatalkan`);
    setBatal(null);
    await muat();
  }

  const batas = data?.batas_terlambat_menit ?? 45;
  const jumlahTerlambat = data
    ? [...data.diterima, ...data.dimasak].filter((p) => menitSejak(p.waktu_masuk_dapur, sekarang) > batas).length
    : 0;

  return (
    <KerangkaStaf
      judul="Kitchen Display"
      keterangan={
        <>
          <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
            {tersambung ? "Tersambung" : "Menyambungkan"}
          </span>
          <span>Merah jika lebih dari {batas} menit</span>
          {jumlahTerlambat > 0 && <span className="kds-terlambat-hitung angka">{jumlahTerlambat} terlambat</span>}
        </>
      }
      aksi={
        <button type="button" className={"tombol tombol--garis" + (bunyi ? " kds-bunyi--nyala" : "")} onClick={nyalakanBunyi} aria-pressed={bunyi}>
          <Ikon nama="lonceng" />
          {bunyi ? "Bunyi menyala" : "Nyalakan bunyi"}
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

      {/* HP: satu kolom sekali tampil, pilih lewat tab. Laptop: tiga kolom berdampingan */}
      <div className="kds-tab" role="tablist" aria-label="Kolom pesanan">
        {KOLOM.map((k) => (
          <button key={k.status} type="button" role="tab" aria-selected={kolomHp === k.status} onClick={() => setKolomHp(k.status)}>
            {k.judul}
            <span className="angka">{data?.[k.status].length ?? "–"}</span>
          </button>
        ))}
      </div>

      <div className="kds">
        {KOLOM.map((k) => {
          const daftar = data?.[k.status] ?? [];
          return (
            <section
              key={k.status}
              className={`kds__kolom kds__kolom--${k.status}` + (kolomHp === k.status ? " kds__kolom--hp" : "")}
              aria-labelledby={`kolom-${k.status}`}
            >
              <h2 id={`kolom-${k.status}`} className="kds__judul">
                {k.judul}
                <span className="angka">{data ? daftar.length : "–"}</span>
              </h2>
              {data === null ? (
                <span className="kerangka-muat" style={{ height: 180, borderRadius: 16 }} />
              ) : daftar.length === 0 ? (
                <Kosong judul={k.kosong} />
              ) : (
                daftar.map((p) => (
                  <KartuDapur
                    key={p.id}
                    pesanan={p}
                    status={k.status}
                    umur={menitSejak(p.waktu_masuk_dapur, sekarang)}
                    batas={batas}
                    baru={baru.has(p.id)}
                    sibuk={sedang === p.id}
                    onMasak={() => ubahStatus(p, "dimasak", `Meja ${p.meja.join(" + ")} mulai dimasak`)}
                    onSiap={() => ubahStatus(p, "siap_saji", `Meja ${p.meja.join(" + ")} siap diantar`)}
                    onBatal={() => setBatal({ pesanan: p })}
                    onBatalItem={(item) => setBatal({ pesanan: p, item })}
                  />
                ))
              )}
            </section>
          );
        })}
      </div>

      {batal && <DialogBatal batal={batal} onTutup={() => setBatal(null)} onKirim={kirimBatal} />}
    </KerangkaStaf>
  );
}

function KartuDapur({ pesanan, status, umur, batas, baru, sibuk, onMasak, onSiap, onBatal, onBatalItem }) {
  const terlambat = status !== "siap_saji" && umur > batas;
  const bisaBatal = status !== "siap_saji";
  return (
    <article
      className={"kartu-dapur" + (terlambat ? " kartu-dapur--terlambat" : "") + (baru ? " kartu-dapur--baru" : "")}
      aria-label={`Pesanan meja ${pesanan.meja.join(" + ")}${terlambat ? ", terlambat" : ""}`}
    >
      <header className="kartu-dapur__kepala">
        <p className="kartu-dapur__meja">{pesanan.meja.join(" + ")}</p>
        <p className="kartu-dapur__umur angka">
          <Ikon nama="jam" ukuran={16} />
          {umur} mnt
        </p>
      </header>
      <p className="kartu-dapur__info">
        <span className="tag">{pesanan.sumber === "qr_meja" ? "QR meja" : pesanan.sumber === "waiters" ? "Waiters" : "Pre-order"}</span>
        <span className="teks-redup angka">#{pesanan.id}</span>
        {terlambat && <span className="tag kartu-dapur__tag-terlambat">Terlambat</span>}
      </p>

      <ul className="kartu-dapur__items">
        {pesanan.items.map((i) => (
          <li key={i.id} className={i.dibatalkan ? "kartu-dapur__item--batal" : undefined}>
            <span className="kartu-dapur__jumlah angka">{i.jumlah}×</span>
            <span className="kartu-dapur__nama">
              <span className="kartu-dapur__nama-teks">{namaMenu(i)}</span>
              {i.catatan && <small>{i.catatan}</small>}
              {i.dibatalkan && <small className="kartu-dapur__batal">Dibatalkan</small>}
            </span>
            {bisaBatal && !i.dibatalkan && (
              <button
                type="button"
                className="tombol tombol--hantu tombol--ikon kartu-dapur__x"
                onClick={() => onBatalItem(i)}
                aria-label={`Batalkan ${namaMenu(i)}`}
                title="Batalkan menu ini"
              >
                <Ikon nama="silang" ukuran={16} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {pesanan.catatan && (
        <p className="kartu-dapur__catatan">
          <Ikon nama="info" ukuran={16} />
          {pesanan.catatan}
        </p>
      )}

      <div className="kartu-dapur__aksi">
        {status === "diterima" && (
          <>
            <button type="button" className="tombol tombol--utama" onClick={onMasak} disabled={sibuk}>
              {sibuk && <span className="spinner" aria-hidden="true" />}
              Mulai masak
            </button>
            <button type="button" className="tombol tombol--garis" onClick={onSiap} disabled={sibuk} title="Untuk menu cepat (minuman, gorengan)">
              Langsung siap
            </button>
          </>
        )}
        {status === "dimasak" && (
          <button type="button" className="tombol tombol--utama" onClick={onSiap} disabled={sibuk}>
            {sibuk && <span className="spinner" aria-hidden="true" />}
            <Ikon nama="centang" />
            Siap saji
          </button>
        )}
        {status === "siap_saji" && <p className="kartu-dapur__tunggu">Menunggu diantar waiters</p>}
        {bisaBatal && (
          <button type="button" className="tautan tautan--netral kartu-dapur__batal-pesanan" onClick={onBatal} disabled={sibuk}>
            Batalkan pesanan
          </button>
        )}
      </div>
    </article>
  );
}

function DialogBatal({ batal, onTutup, onKirim }) {
  const [alasan, setAlasan] = useState(batal.item ? "Habis" : "");
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");
  const { pesanan, item } = batal;

  async function kirim() {
    setSedangKirim(true);
    setGalat("");
    try {
      await onKirim(alasan.trim());
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  const valid = alasan.trim().length >= 3;
  return (
    <Dialog
      judul={item ? `Batalkan ${namaMenu(item)}?` : `Batalkan pesanan meja ${pesanan.meja.join(" + ")}?`}
      keterangan={
        item
          ? "Menu lain di pesanan ini tetap dimasak. Waiters mendapat tugas memberi tahu meja."
          : "Semua menu di pesanan ini tidak dimasak dan tidak masuk tagihan."
      }
      onTutup={onTutup}
      kaki={
        <div className="dialog__tombol">
          <button type="button" className="tombol tombol--garis tombol--besar" onClick={onTutup}>
            Kembali
          </button>
          <button type="button" className="tombol tombol--bahaya tombol--besar" onClick={() => void kirim()} disabled={!valid || sedangKirim}>
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            Batalkan
          </button>
        </div>
      }
    >
      <div className="alasan-cepat" role="group" aria-label="Alasan cepat">
        {ALASAN_CEPAT.map((a) => (
          <button key={a} type="button" className="pil-alasan" aria-pressed={alasan === a} onClick={() => setAlasan(a)}>
            {a}
          </button>
        ))}
      </div>
      <div className="field">
        <label className="field__label" htmlFor="alasan-batal">
          Alasan
        </label>
        <input id="alasan-batal" value={alasan} maxLength={200} onChange={(e) => setAlasan(e.target.value)} autoComplete="off" />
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
