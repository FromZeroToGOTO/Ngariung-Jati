import { useCallback, useEffect, useRef, useState } from "react";
import { Kosong } from "../components/DasborStaf";
import DialogBatalPesanan, { namaMenuPesanan as namaMenu } from "../components/DialogBatalPesanan";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import { bunyikan, siapkanAudio } from "../lib/bunyi";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanDapur.css";

// Kitchen Display (FR-KDS-01..04), laptop dapur: GET /kitchen/orders.
// Aksi: PATCH /orders/:id/status (dimasak, siap_saji), centang per menu (PATCH /orders/:id/items/:itemId/ready,
// revisi 8 Des), batal pesanan / batal per menu.
// Real-time: pesanan:baru (bunyi + sorot), pesanan:status, pesanan:item_batal, pesanan:item_siap -> data diambil ulang.
// Lama di dapur dan penanda terlambat dihitung ulang di browser tiap 30 detik, tanpa menunggu server.

const KOLOM = [
  { status: "diterima", judul: "Diterima", kosong: "Belum ada pesanan baru" },
  { status: "dimasak", judul: "Dimasak", kosong: "Tidak ada yang sedang dimasak" },
  { status: "siap_saji", judul: "Siap saji", kosong: "Belum ada yang menunggu diantar" },
];
const SOROT_MS = 6000;

const menitSejak = (waktu, sekarang) => Math.max(0, Math.floor((sekarang - new Date(waktu).getTime()) / 60_000));

export default function HalamanDapur() {
  const { tampilkan } = useToast();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [kolomHp, setKolomHp] = useState("diterima");
  const [sedang, setSedang] = useState(null); // id pesanan yang sedang diproses
  const [sedangItem, setSedangItem] = useState(null); // id menu yang sedang dicentang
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
      "pesanan:item_siap": muatSebentarLagi,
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
    // Judul dari KerangkaStaf ("Kitchen Display · Dapur") diberi angka di depan
    if (jumlahDiterima > 0) document.title = `(${jumlahDiterima}) ${asli}`;
    return () => {
      document.title = asli;
    };
  }, [jumlahDiterima]);

  function nyalakanBunyi() {
    if (bunyi) {
      setBunyi(false);
      return;
    }
    audio.current = siapkanAudio(audio.current);
    if (!audio.current) return;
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

  async function centangItem(item) {
    setSedangItem(item.id);
    try {
      await api.patch(`/orders/${item.order_id}/items/${item.id}/ready`, { siap: !item.waktu_siap });
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      await muat();
      setSedangItem(null);
    }
  }

  async function kirimBatal(alasan, kembalikanStok) {
    const { pesanan, item } = batal;
    const url = item ? `/orders/${pesanan.id}/items/${item.id}/cancel` : `/orders/${pesanan.id}/cancel`;
    await api.patch(url, { alasan_batal: alasan, kembalikan_stok: kembalikanStok });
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
        <button type="button" className={"tombol tombol--garis" + (bunyi ? " tombol--nyala" : "")} onClick={nyalakanBunyi} aria-pressed={bunyi}>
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
                    sedangItem={sedangItem}
                    onCentang={(item) => centangItem({ ...item, order_id: p.id })}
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

      {batal && (
        <DialogBatalPesanan meja={batal.pesanan.meja} item={batal.item} onTutup={() => setBatal(null)} onKirim={kirimBatal} />
      )}
    </KerangkaStaf>
  );
}

function KartuDapur({ pesanan, status, umur, batas, baru, sibuk, sedangItem, onCentang, onMasak, onSiap, onBatal, onBatalItem }) {
  const terlambat = status !== "siap_saji" && umur > batas;
  // Revisi 8 Des: menu dicentang satu per satu selama diterima/dimasak; setelah "Siap saji" centang terkunci
  const bisaCentang = status !== "siap_saji";
  const aktif = pesanan.items.filter((i) => !i.dibatalkan);
  const sudahSemua = aktif.length > 0 && aktif.every((i) => i.waktu_siap);
  // 1 Des: menu boleh dihapus di semua kolom, termasuk siap saji (mis. ternyata habis atau salah masak)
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
          <li
            key={i.id}
            className={i.dibatalkan ? "kartu-dapur__item--batal" : i.waktu_siap ? "kartu-dapur__item--siap" : undefined}
          >
            {i.dibatalkan ? (
              <span className="kartu-dapur__centang kartu-dapur__centang--kosong" aria-hidden="true" />
            ) : (
              <button
                type="button"
                className={"kartu-dapur__centang" + (i.waktu_siap ? " kartu-dapur__centang--nyala" : "")}
                onClick={() => onCentang(i)}
                disabled={!bisaCentang || sibuk || sedangItem === i.id}
                aria-pressed={Boolean(i.waktu_siap)}
                aria-label={`${i.waktu_siap ? "Lepas centang" : "Centang siap"} ${namaMenu(i)}`}
                title={bisaCentang ? (i.waktu_siap ? "Lepas centang (salah centang)" : "Tandai menu ini sudah jadi") : "Sudah siap saji"}
              >
                {i.waktu_siap && <Ikon nama="centang" ukuran={16} />}
              </button>
            )}
            <span className="kartu-dapur__jumlah angka">{i.jumlah}×</span>
            <span className="kartu-dapur__nama">
              <span className="kartu-dapur__nama-teks">{namaMenu(i)}</span>
              {i.catatan && <small>{i.catatan}</small>}
              {i.dibatalkan && <small className="kartu-dapur__batal">Dibatalkan</small>}
              {!i.dibatalkan && i.waktu_siap && (
                <small className="kartu-dapur__siap angka">Siap · {i.lama_siap_menit ?? 0} mnt</small>
              )}
            </span>
            {!i.dibatalkan && (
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
          <button
            type="button"
            className={"tombol tombol--utama" + (sudahSemua ? " kartu-dapur__siap-semua" : "")}
            onClick={onSiap}
            disabled={sibuk}
            title={sudahSemua ? "Semua menu sudah dicentang" : "Menu yang belum dicentang ikut ditandai siap"}
          >
            {sibuk && <span className="spinner" aria-hidden="true" />}
            <Ikon nama="centang" />
            Siap saji
          </button>
        )}
        {status === "siap_saji" && <p className="kartu-dapur__tunggu">Menunggu diantar waiters</p>}
        <button type="button" className="tautan tautan--netral kartu-dapur__batal-pesanan" onClick={onBatal} disabled={sibuk}>
          Batalkan pesanan
        </button>
      </div>
    </article>
  );
}
