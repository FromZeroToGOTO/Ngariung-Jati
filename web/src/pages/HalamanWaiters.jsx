import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Kosong } from "../components/DasborStaf";
import DialogBatalPesanan, { namaMenuPesanan } from "../components/DialogBatalPesanan";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { formatJamWib, formatRupiah } from "../lib/antrean";
import { ambilSemuaHalaman, api, getErrorMessage } from "../lib/api";
import { bunyikan, siapkanAudio } from "../lib/bunyi";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanWaiters.css";

// Layar waiters (HP): GET /orders?status=siap_saji, GET /orders?status=pre_order, GET /orders/cancelled-items,
// GET /sessions/active.
// Tab Antar: pre-order tamu yang sudah duduk (revisi 7 Des: tamu mengirim sendiri dari HP; waiters hanya kirim / batal
// atas persetujuan tamu, wajib centang "Sudah disetujui tamu" -> tamu_setuju: true), pesanan siap diantar
// (PATCH status disajikan), dan menu batal yang wajib disampaikan ke meja.
// Tab Meja: kunjungan aktif -> catat pesanan untuk tamu yang perlu dibantu (/waiters/pesan/:id).
// Tab Antar juga menampilkan meja yang memanggil pelayan (GET /sessions/active, panggil_pelayan), paling lama di atas;
// "Sudah didatangi" -> PATCH /sessions/:id/call-waiter/handled; kartunya hilang tetapi tetap tercatat di riwayat hari ini
// (GET /waiter-calls, di bawah tab Antar).
// Revisi 8 Des: "Sebagian siap" = pesanan yang masih dimasak tetapi sebagian menunya sudah dicentang dapur
// (GET /orders?status=dimasak), supaya menu yang sudah jadi bisa diantar duluan.
// Real-time: pesanan:siap, pesanan:item_siap, dan pelayan:dipanggil (bunyi + getar + toast), menu batal,
// perubahan pesanan dan kunjungan.

const STATUS_DUDUK = ["duduk", "hadir_sebagian"];

const LABEL_TAGIHAN = { belum_ada: null, belum_lunas: "Tagihan belum lunas", lunas: "Lunas" };
const menitSejak = (waktu, sekarang) => Math.max(0, Math.floor((sekarang - new Date(waktu).getTime()) / 60_000));

export default function HalamanWaiters() {
  const { tampilkan } = useToast();
  const [siap, setSiap] = useState(null);
  const [sebagian, setSebagian] = useState(null); // masih dimasak, sebagian menu sudah dicentang dapur
  const [preOrder, setPreOrder] = useState(null); // pre-order tamu yang sudah duduk, belum dikirim ke dapur
  const [batal, setBatal] = useState(null);
  const [kunjungan, setKunjungan] = useState(null);
  const [riwayat, setRiwayat] = useState(null); // riwayat panggil pelayan hari ini
  const [batalPreOrder, setBatalPreOrder] = useState(null);
  const [disetujui, setDisetujui] = useState(() => new Set()); // id pre-order yang sudah dicentang "Sudah disetujui tamu"
  const [galat, setGalat] = useState("");
  const [tab, setTab] = useState("antar");
  const [sedang, setSedang] = useState(null); // "saji-12" atau "info-103"
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [bunyi, setBunyi] = useState(false);
  const audio = useRef(null);

  const muat = useCallback(async () => {
    try {
      // Semua halaman: dulu hanya 100 terbaru, padahal pre-order yang sudah duduk justru yang paling lama dipesan
      // (saat ramai bisa terpotong dan tidak pernah dikirim ke dapur)
      const [siapSaji, dimasak, semuaPreOrder, rBatal, rKunjungan, rRiwayat] = await Promise.all([
        ambilSemuaHalaman("/orders", { status: "siap_saji" }),
        ambilSemuaHalaman("/orders", { status: "dimasak" }),
        ambilSemuaHalaman("/orders", { status: "pre_order" }),
        api.get("/orders/cancelled-items"),
        api.get("/sessions/active"),
        api.get("/waiter-calls"),
      ]);
      setSiap(siapSaji.items);
      // Paling lama masuk dapur di atas
      setSebagian(dimasak.items.filter((p) => p.items.some((i) => !i.dibatalkan && i.waktu_siap)).reverse());
      // Yang masih antre belum bisa dikirim; paling lama dipesan di atas
      setPreOrder(semuaPreOrder.items.filter((p) => STATUS_DUDUK.includes(p.antrean?.status)).reverse());
      setBatal(rBatal.data.data.items);
      setKunjungan(rKunjungan.data.data.items);
      setRiwayat(rRiwayat.data.data.items);
      setSekarang(Date.now());
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  const muatSebentarLagi = useMuatOtomatis(muat);
  const beriTahu = (pesan) => {
    if (bunyi) bunyikan(audio.current);
    navigator.vibrate?.([150, 80, 150]);
    tampilkan(pesan, "info");
  };
  const tersambung = useSoketStaf(
    {
      "pesanan:siap": (isi) => {
        beriTahu(`Meja ${isi.meja.join(" + ")} siap diantar`);
        muatSebentarLagi();
      },
      "pesanan:item_batal": (isi) => {
        beriTahu(`${isi.item.nama_menu} dibatalkan di meja ${isi.meja.join(" + ")}, sampaikan ke tamu`);
        muatSebentarLagi();
      },
      "pesanan:item_siap": (isi) => {
        if (isi.siap) beriTahu(`${isi.jumlah}× ${isi.nama_menu} meja ${isi.meja.join(" + ")} sudah jadi`);
        muatSebentarLagi();
      },
      "pesanan:status": muatSebentarLagi,
      "pesanan:baru": muatSebentarLagi,
      // Tamu mengirim / membatalkan pre-order dari HP: kartunya hilang dari daftar
      "pre_order:berubah": muatSebentarLagi,
      "kunjungan:baru": muatSebentarLagi,
      "kunjungan:selesai": muatSebentarLagi,
      "pelayan:dipanggil": (isi) => {
        beriTahu(`Meja ${isi.meja.join(" + ")} memanggil pelayan`);
        muatSebentarLagi();
      },
      "pelayan:ditangani": muatSebentarLagi,
    },
    () => void muat(),
  );

  useEffect(() => {
    const pewaktu = setInterval(() => setSekarang(Date.now()), 30_000);
    return () => clearInterval(pewaktu);
  }, []);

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

  async function aksi(kunci, permintaan, pesanSukses) {
    setSedang(kunci);
    try {
      await permintaan();
      tampilkan(pesanSukses);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      await muat();
      setSedang(null);
    }
  }

  const ubahSetuju = (id, setuju) =>
    setDisetujui((lama) => {
      const baru = new Set(lama);
      if (setuju) baru.add(id);
      else baru.delete(id);
      return baru;
    });

  /**
   * Kirim pre-order ke dapur atas permintaan tamu (tamu tanpa HP), setelah dicentang "Sudah disetujui tamu".
   * Waiters tidak bisa mengubah isinya: menu yang habis -> tamu yang mengubah pesanannya dari HP
   */
  async function kirimPreOrder(p) {
    setSedang(`po-${p.id}`);
    try {
      await api.post(`/orders/${p.id}/confirm`, { tamu_setuju: true });
      tampilkan(`Pre-order meja ${p.meja.join(" + ")} masuk dapur`);
    } catch (error) {
      const errors = error.response?.data?.errors;
      const habis = Array.isArray(errors) ? errors.filter((e) => e.order_item_id) : [];
      if (habis.length > 0) {
        tampilkan(`${habis.map((h) => h.message).join(", ")}. Minta tamu mengubah pesanannya dari HP`, "galat");
      } else tampilkan(getErrorMessage(error), "galat");
    } finally {
      ubahSetuju(p.id, false);
      await muat();
      setSedang(null);
    }
  }

  // Meja yang memanggil pelayan, paling lama menunggu di atas
  const dipanggil = (kunjungan ?? [])
    .filter((k) => k.panggil_pelayan)
    .sort((a, b) => new Date(a.panggil_pelayan) - new Date(b.panggil_pelayan));
  const jumlahAntar =
    dipanggil.length + (preOrder?.length ?? 0) + (sebagian?.length ?? 0) + (siap?.length ?? 0) + (batal?.length ?? 0);

  return (
    <KerangkaStaf
      judul="Pesanan"
      keterangan={
        <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>{tersambung ? "Tersambung" : "Menyambungkan"}</span>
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

      <div className="tab-waiters" role="tablist" aria-label="Tugas waiters">
        <button type="button" role="tab" aria-selected={tab === "antar"} onClick={() => setTab("antar")}>
          Antar
          {jumlahAntar > 0 && <span className="tab-waiters__hitung angka">{jumlahAntar}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === "meja"} onClick={() => setTab("meja")}>
          Meja
          <span className="angka teks-redup">{kunjungan?.length ?? ""}</span>
        </button>
      </div>

      {tab === "antar" ? (
        <div className="waiters" role="tabpanel" aria-label="Antar">
          {dipanggil.length > 0 && (
            <section aria-labelledby="judul-dipanggil">
              <div className="bagian__kepala">
                <h2 id="judul-dipanggil">
                  Tamu memanggil <span className="bagian__hitung">{dipanggil.length}</span>
                </h2>
                <p className="teks-redup">Datangi mejanya, lalu tandai sudah didatangi</p>
              </div>
              <div className="waiters__tumpuk">
                {dipanggil.map((k) => {
                  const nomor = k.meja.map((m) => m.nomor).join(" + ");
                  return (
                    <article key={k.id} className="kartu kartu-antar kartu-panggil muncul">
                      <header className="kartu-antar__kepala">
                        <p className="kartu-antar__meja">{nomor}</p>
                        <p className="kartu-antar__waktu angka">
                          <Ikon nama="lonceng" ukuran={16} />
                          {menitSejak(k.panggil_pelayan, sekarang) === 0
                            ? "baru saja"
                            : `${menitSejak(k.panggil_pelayan, sekarang)} mnt lalu`}
                        </p>
                      </header>
                      <button
                        type="button"
                        className="tombol tombol--utama tombol--besar"
                        disabled={sedang === `panggil-${k.id}`}
                        onClick={() =>
                          aksi(`panggil-${k.id}`, () => api.patch(`/sessions/${k.id}/call-waiter/handled`), `Panggilan meja ${nomor} selesai`)
                        }
                      >
                        {sedang === `panggil-${k.id}` ? <span className="spinner" aria-hidden="true" /> : <Ikon nama="centang" />}
                        Sudah didatangi
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {preOrder?.length > 0 && (
            <section aria-labelledby="judul-pre-order">
              <div className="bagian__kepala">
                <h2 id="judul-pre-order">
                  Pre-order menunggu tamu <span className="bagian__hitung">{preOrder.length}</span>
                </h2>
                <p className="teks-redup">Tamu mengirim sendiri dari HP setelah scan meja. Bantu hanya kalau tamu memintanya</p>
              </div>
              <div className="waiters__tumpuk">
                {preOrder.map((p) => (
                  <article key={p.id} className="kartu kartu-antar kartu-pre-order muncul">
                    <header className="kartu-antar__kepala">
                      <p className="kartu-antar__meja">{p.meja.join(" + ")}</p>
                      <p className="kartu-antar__waktu">
                        {p.antrean.nomor} · {p.antrean.nama}
                      </p>
                    </header>
                    <ul className="kartu-antar__items">
                      {p.items
                        .filter((i) => !i.dibatalkan)
                        .map((i) => (
                          <li key={i.id}>
                            <span className="angka">{i.jumlah}×</span>
                            <span>
                              {namaMenuPesanan(i)}
                              {i.catatan && <small>{i.catatan}</small>}
                            </span>
                          </li>
                        ))}
                    </ul>
                    {p.catatan && <p className="kartu-pre-order__catatan">Catatan: {p.catatan}</p>}
                    <p className="kartu-pre-order__total angka">Total {formatRupiah(p.total)}</p>
                    {/* Keputusan di tangan tamu: kirim / batal dari sini hanya setelah tamu menyetujui */}
                    <label className="kartu-pre-order__setuju">
                      <input
                        type="checkbox"
                        checked={disetujui.has(p.id)}
                        onChange={(e) => ubahSetuju(p.id, e.target.checked)}
                      />
                      Sudah disetujui tamu
                    </label>
                    <div className="kartu-pre-order__aksi">
                      <button
                        type="button"
                        className="tombol tombol--utama tombol--besar"
                        disabled={!disetujui.has(p.id) || sedang === `po-${p.id}`}
                        onClick={() => void kirimPreOrder(p)}
                      >
                        {sedang === `po-${p.id}` ? <span className="spinner" aria-hidden="true" /> : <Ikon nama="kirim" />}
                        Kirim ke dapur
                      </button>
                      <button
                        type="button"
                        className="tombol tombol--garis tombol--besar"
                        disabled={!disetujui.has(p.id)}
                        onClick={() => setBatalPreOrder(p)}
                      >
                        Batalkan
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {sebagian?.length > 0 && (
            <section aria-labelledby="judul-sebagian">
              <div className="bagian__kepala">
                <h2 id="judul-sebagian">
                  Sebagian siap <span className="bagian__hitung">{sebagian.length}</span>
                </h2>
                <p className="teks-redup">Menu yang dicentang dapur sudah jadi, boleh diantar duluan</p>
              </div>
              <div className="waiters__tumpuk">
                {sebagian.map((p) => (
                  <article key={p.id} className="kartu kartu-antar muncul">
                    <header className="kartu-antar__kepala">
                      <p className="kartu-antar__meja">{p.meja.join(" + ")}</p>
                      <p className="kartu-antar__waktu angka">
                        {p.items.filter((i) => !i.dibatalkan && i.waktu_siap).length}/{p.items.filter((i) => !i.dibatalkan).length} menu
                      </p>
                    </header>
                    <ul className="kartu-antar__items">
                      {p.items
                        .filter((i) => !i.dibatalkan)
                        .map((i) => (
                          <li key={i.id} className={i.waktu_siap ? "kartu-antar__item--siap" : "kartu-antar__item--masak"}>
                            <span className="kartu-antar__tanda" aria-hidden="true">
                              {i.waktu_siap && <Ikon nama="centang" ukuran={14} />}
                            </span>
                            <span className="angka">{i.jumlah}×</span>
                            <span>
                              {namaMenuPesanan(i)}
                              <small>{i.waktu_siap ? "Sudah jadi" : "Masih dimasak"}</small>
                            </span>
                          </li>
                        ))}
                    </ul>
                  </article>
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="judul-siap">
            <div className="bagian__kepala">
              <h2 id="judul-siap">
                Siap diantar <span className="bagian__hitung">{siap?.length ?? ""}</span>
              </h2>
              <p className="teks-redup">Paling lama siap di atas</p>
            </div>
            {siap === null ? (
              <span className="kerangka-muat" style={{ display: "block", height: 140, borderRadius: 16 }} />
            ) : siap.length === 0 ? (
              <Kosong judul="Belum ada yang siap">Pesanan muncul di sini begitu dapur menekan Siap saji</Kosong>
            ) : (
              <div className="waiters__tumpuk">
                {siap.map((p) => (
                  <article key={p.id} className="kartu kartu-antar muncul">
                    <header className="kartu-antar__kepala">
                      <p className="kartu-antar__meja">{p.meja.join(" + ")}</p>
                      <p className="kartu-antar__waktu angka">
                        <Ikon nama="jam" ukuran={16} />
                        siap {menitSejak(p.waktu_siap, sekarang)} mnt
                      </p>
                    </header>
                    <ul className="kartu-antar__items">
                      {p.items
                        .filter((i) => !i.dibatalkan)
                        .map((i) => (
                          <li key={i.id}>
                            <span className="angka">{i.jumlah}×</span>
                            <span>
                              {namaMenuPesanan(i)}
                              {i.catatan && <small>{i.catatan}</small>}
                            </span>
                          </li>
                        ))}
                    </ul>
                    <button
                      type="button"
                      className="tombol tombol--utama tombol--besar tombol--penuh"
                      disabled={sedang === `saji-${p.id}`}
                      onClick={() =>
                        aksi(`saji-${p.id}`, () => api.patch(`/orders/${p.id}/status`, { status: "disajikan" }), `Meja ${p.meja.join(" + ")} sudah disajikan`)
                      }
                    >
                      {sedang === `saji-${p.id}` ? <span className="spinner" aria-hidden="true" /> : <Ikon nama="centang" />}
                      Sudah disajikan
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section aria-labelledby="judul-batal">
            <div className="bagian__kepala">
              <h2 id="judul-batal">
                Perlu disampaikan <span className="bagian__hitung">{batal?.length ?? ""}</span>
              </h2>
              <p className="teks-redup">Datangi meja, beri tahu tamu</p>
            </div>
            {batal === null ? null : batal.length === 0 ? (
              <Kosong judul="Tidak ada menu batal yang perlu disampaikan" />
            ) : (
              <ul className="daftar-batal">
                {batal.map((b) => (
                  <li key={b.id} className="kartu kartu-batal">
                    <div className="kartu-batal__isi">
                      <p className="kartu-batal__meja">{b.meja.join(" + ")}</p>
                      <p className="kartu-batal__menu">
                        <span className="angka">{b.jumlah}×</span> {namaMenuPesanan(b)}
                      </p>
                      <p className="teks-redup kartu-batal__meta">
                        {b.alasan_batal}
                        {b.dibatalkan_oleh && ` · ${b.dibatalkan_oleh}`} · <span className="angka">{formatJamWib(b.waktu_batal)}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      className="tombol tombol--garis"
                      disabled={sedang === `info-${b.id}`}
                      onClick={() =>
                        aksi(`info-${b.id}`, () => api.patch(`/orders/${b.order_id}/items/${b.id}/informed`), `Pembatalan ${b.nama_menu} sudah disampaikan`)
                      }
                    >
                      {sedang === `info-${b.id}` && <span className="spinner" aria-hidden="true" />}
                      Sudah disampaikan
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {riwayat?.length > 0 && (
            <details className="riwayat-panggil">
              <summary>
                Riwayat panggilan hari ini <span className="bagian__hitung">{riwayat.length}</span>
              </summary>
              <ul>
                {riwayat.map((r) => (
                  <li key={r.id}>
                    <span className="riwayat-panggil__meja">{r.meja.join(" + ")}</span>
                    <span className="teks-redup angka">
                      {formatJamWib(r.waktu_panggil)}
                      {r.waktu_ditangani
                        ? ` · didatangi ${formatJamWib(r.waktu_ditangani)}${r.ditangani_oleh ? ` oleh ${r.ditangani_oleh}` : ""} (${r.lama_menunggu_menit} mnt)`
                        : " · masih menunggu"}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      ) : (
        <div role="tabpanel" aria-label="Meja">
          {kunjungan === null ? (
            <span className="kerangka-muat" style={{ display: "block", height: 120, borderRadius: 16 }} />
          ) : kunjungan.length === 0 ? (
            <Kosong judul="Belum ada meja terisi">Meja yang didudukkan penerima tamu muncul di sini</Kosong>
          ) : (
            <ul className="daftar-meja-waiters">
              {kunjungan.map((k) => (
                <li key={k.id} className="kartu meja-waiters">
                  <div>
                    <p className="meja-waiters__nomor">{k.meja.map((m) => m.nomor).join(" + ")}</p>
                    <p className="teks-redup angka">
                      {k.jumlah_orang} orang · duduk {menitSejak(k.waktu_duduk, sekarang)} mnt · {k.jumlah_pesanan} pesanan · PIN{" "}
                      <strong>{k.pin}</strong>
                    </p>
                    {k.panggil_pelayan && <span className="tag tag--aksen">Memanggil pelayan</span>}
                    {k.pre_order_menunggu && <span className="tag tag--aksen">Pre-order belum dikirim</span>}
                    {LABEL_TAGIHAN[k.status_tagihan] && <span className="tag">{LABEL_TAGIHAN[k.status_tagihan]}</span>}
                  </div>
                  <Link className="tombol tombol--utama" to={`/waiters/pesan/${k.id}`}>
                    <Ikon nama="tambah" />
                    Catat pesanan
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {batalPreOrder && (
        <DialogBatalPesanan
          meja={batalPreOrder.meja}
          pakaiStok={false}
          onTutup={() => setBatalPreOrder(null)}
          onKirim={async (alasan) => {
            await api.patch(`/orders/${batalPreOrder.id}/cancel`, { alasan_batal: alasan, tamu_setuju: true });
            ubahSetuju(batalPreOrder.id, false);
            tampilkan(`Pre-order meja ${batalPreOrder.meja.join(" + ")} dibatalkan`);
            setBatalPreOrder(null);
            await muat();
          }}
        />
      )}

    </KerangkaStaf>
  );
}
