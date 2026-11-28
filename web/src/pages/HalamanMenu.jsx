import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, getErrorMessage } from "../lib/api";
import { formatRupiah } from "../lib/antrean";
import { buatSoketPelanggan } from "../lib/socket";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import "./HalamanAntreanPelanggan.css";
import "./HalamanMenu.css";

// Menu digital pelanggan (/menu): GET /public/menu + rekomendasi (POST /public/recommendations, model Devario).
// Label "Habis" ikut berubah tanpa refresh: join room "menu", event menu:ketersediaan.
// Filter dikerjakan di browser karena semua 53 menu sudah dimuat sekali.

const FILTER_JENIS = [
  { kunci: "ayam", label: "Ayam" },
  { kunci: "ikan", label: "Ikan" },
  { kunci: "sayur", label: "Sayur" },
];
const PILIHAN_BUDGET = [
  { nilai: 0, label: "Semua harga" },
  { nilai: 15000, label: "Sampai Rp15.000" },
  { nilai: 25000, label: "Sampai Rp25.000" },
  { nilai: 50000, label: "Sampai Rp50.000" },
];

/** Gabungkan isi event menu:ketersediaan ke data menu yang sedang tampil */
function terapkanKetersediaan(data, isi) {
  if (!data) return data;
  return {
    ...data,
    kategori: data.kategori.map((k) => ({
      ...k,
      items: k.items.map((m) =>
        m.id !== isi.menu_item_id
          ? m
          : {
              ...m,
              tersedia: isi.tersedia,
              bisa_dipesan: isi.bisa_dipesan,
              varian: m.varian.map((v) => {
                const baru = isi.varian.find((x) => x.id === v.id);
                return baru ? { ...v, tersedia: baru.tersedia, bisa_dipesan: baru.bisa_dipesan } : v;
              }),
            },
      ),
    })),
  };
}

export default function HalamanMenu() {
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [tersambung, setTersambung] = useState(false);
  const [cari, setCari] = useState("");
  const [jenis, setJenis] = useState([]); // ["ayam", "ikan", ...]
  const [tidakPedas, setTidakPedas] = useState(false);
  const [budget, setBudget] = useState(0);
  const [saran, setSaran] = useState(null); // { rekomendasi, sumber }

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/public/menu");
      setData(res.data);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  // Real-time: tanda "Habis" dari dapur langsung tampil
  useEffect(() => {
    const socket = buatSoketPelanggan();
    socket.on("connect", () => {
      socket.emit("join", { tipe: "menu" }, (jawab) => setTersambung(Boolean(jawab?.ok)));
      void muat(); // kabar yang terlewat selama terputus tidak dikirim ulang
    });
    socket.on("disconnect", () => setTersambung(false));
    socket.on("connect_error", () => setTersambung(false));
    socket.on("menu:ketersediaan", (isi) => setData((lama) => terapkanKetersediaan(lama, isi)));
    socket.connect();
    const pertama = setTimeout(() => void muat(), 0);
    return () => {
      clearTimeout(pertama);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [muat]);

  // Rekomendasi mengikuti filter jenis dan budget (jeda sebentar supaya tidak dikirim tiap ketukan)
  const jedaSaran = useRef(null);
  useEffect(() => {
    clearTimeout(jedaSaran.current);
    jedaSaran.current = setTimeout(() => {
      api
        .post("/public/recommendations", { preferensi: jenis, ...(budget > 0 && { budget_per_orang: budget }) })
        .then(({ data: res }) => setSaran(res.data))
        .catch(() => setSaran({ rekomendasi: [], sumber: "gagal" }));
    }, 400);
    return () => clearTimeout(jedaSaran.current);
  }, [jenis, budget]);

  // Ketersediaan saran mengikuti data menu terbaru (kalau barusan ditandai habis, saran ikut disembunyikan)
  const menuPerId = useMemo(() => new Map((data?.kategori ?? []).flatMap((k) => k.items.map((m) => [m.id, m]))), [data]);
  const saranTampil = (saran?.rekomendasi ?? []).filter((r) => menuPerId.get(r.menu_item_id)?.bisa_dipesan !== false);

  const kataCari = cari.trim().toLowerCase();
  const cocok = (m) =>
    (!kataCari || m.nama.toLowerCase().includes(kataCari) || (m.deskripsi ?? "").toLowerCase().includes(kataCari)) &&
    (jenis.length === 0 || jenis.some((t) => m.tag.includes(t))) &&
    (!tidakPedas || !m.tag.includes("pedas")) &&
    (!budget || (m.harga_mulai ?? Infinity) <= budget);

  const kategori = (data?.kategori ?? []).map((k) => ({ ...k, items: k.items.filter(cocok) })).filter((k) => k.items.length);
  const jumlahTampil = kategori.reduce((s, k) => s + k.items.length, 0);
  const adaFilter = Boolean(kataCari || jenis.length || tidakPedas || budget);

  function hapusFilter() {
    setCari("");
    setJenis([]);
    setTidakPedas(false);
    setBudget(0);
  }

  const toggleJenis = (kunci) => setJenis((lama) => (lama.includes(kunci) ? lama.filter((x) => x !== kunci) : [...lama, kunci]));

  return (
    <KerangkaPelanggan judul="Menu">
      {/* ---------- Filter ---------- */}
      <section className="kartu menu__filter" aria-label="Cari dan filter menu">
        <div className="field">
          <label htmlFor="cari-menu">Cari menu</label>
          <input
            id="cari-menu"
            type="search"
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            placeholder="Misalnya: nila, sambel, jus"
            autoComplete="off"
          />
        </div>
        <div className="menu__chips" role="group" aria-label="Filter">
          <button
            type="button"
            className="menu__chip"
            aria-pressed={tidakPedas}
            onClick={() => setTidakPedas((x) => !x)}
          >
            Tidak pedas
          </button>
          {FILTER_JENIS.map((f) => (
            <button
              key={f.kunci}
              type="button"
              className="menu__chip"
              aria-pressed={jenis.includes(f.kunci)}
              onClick={() => toggleJenis(f.kunci)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="budget-menu">Budget per menu</label>
          <select id="budget-menu" className="menu__select" value={budget} onChange={(e) => setBudget(Number(e.target.value))}>
            {PILIHAN_BUDGET.map((p) => (
              <option key={p.nilai} value={p.nilai}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* ---------- Rekomendasi (model Devario; cadangan: favorit PIC) ---------- */}
      {saranTampil.length > 0 && (
        <section className="kartu" aria-labelledby="judul-saran">
          <h2 id="judul-saran" className="menu__subjudul">
            {saran.sumber === "ai" ? "Rekomendasi untuk kamu" : "Menu favorit pelanggan"}
          </h2>
          <ol className="menu__saran">
            {saranTampil.map((r) => (
              <li key={r.menu_variant_id}>
                <a href={`#menu-${r.menu_item_id}`} className="menu__saran-item">
                  <strong>{r.nama}</strong>
                  <span className="menu__saran-harga">
                    {r.varian !== "Reguler" && `${r.varian} · `}
                    {formatRupiah(r.harga)}
                  </span>
                  {/* Alasan dari model berbeda per menu; alasan cadangan sama semua, cukup di judul */}
                  {saran.sumber === "ai" && <span className="teks-redup">{r.alasan}</span>}
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* ---------- Lompat ke kategori ---------- */}
      {data && !adaFilter && (
        <nav className="menu__lompat" aria-label="Kategori menu">
          {data.kategori.map((k) => (
            <a key={k.kategori} href={`#kategori-${k.kategori}`}>
              {k.label}
            </a>
          ))}
        </nav>
      )}

      <p className="menu__keterangan teks-redup">
        {data ? `${jumlahTampil} dari ${data.kategori.reduce((s, k) => s + k.items.length, 0)} menu` : " "}
        <span className={`antrean-p__langsung${tersambung ? " antrean-p__langsung--aktif" : ""}`}>
          <span aria-hidden="true" />
          {tersambung ? "Stok diperbarui langsung" : "Menyambungkan..."}
        </span>
      </p>

      {/* ---------- Daftar menu ---------- */}
      {!data && (
        <p className="kartu teks-redup" aria-live="polite">
          {galat ? "Menu belum bisa dimuat. Coba muat ulang halaman." : "Memuat menu..."}
        </p>
      )}
      {data && jumlahTampil === 0 && (
        <div className="kartu antrean-p__tengah">
          <p>Tidak ada menu yang cocok dengan filter ini.</p>
          <button type="button" className="tombol tombol--garis" onClick={hapusFilter}>
            Hapus semua filter
          </button>
        </div>
      )}
      {kategori.map((k) => (
        <section key={k.kategori} id={`kategori-${k.kategori}`} className="kartu menu__kategori" aria-labelledby={`judul-${k.kategori}`}>
          <h2 id={`judul-${k.kategori}`} className="menu__subjudul">
            {k.label}
          </h2>
          <ul className="menu__daftar">
            {k.items.map((m) => (
              <li key={m.id} id={`menu-${m.id}`} className={`menu__item${m.bisa_dipesan ? "" : " menu__item--habis"}`}>
                {m.foto_url && (
                  <img className="menu__foto" src={m.foto_url} alt={m.nama} width="72" height="72" loading="lazy" />
                )}
                <div className="menu__isi">
                  <p className="menu__nama">
                    {m.nama}
                    {m.andalan && <span className="chip chip--kuning">Andalan</span>}
                    {!m.bisa_dipesan && <span className="chip menu__habis">Habis</span>}
                  </p>
                  {m.deskripsi && <p className="menu__deskripsi">{m.deskripsi}</p>}
                  {m.satuan && <p className="menu__satuan">{m.satuan}</p>}
                </div>
                <ul className="menu__harga" aria-label={`Harga ${m.nama}`}>
                  {m.varian.map((v) => (
                    <li key={v.id} className={v.bisa_dipesan ? "" : "menu__harga--habis"}>
                      {m.varian.length > 1 && <span>{v.nama}</span>}
                      <strong>{formatRupiah(v.harga)}</strong>
                      {!v.bisa_dipesan && m.bisa_dipesan && <small>habis</small>}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </KerangkaPelanggan>
  );
}
