import { useCallback, useEffect, useMemo, useState } from "react";
import { AngkaKartu, Kosong } from "../components/DasborStaf";
import Dialog from "../components/Dialog";
import DialogDudukkan from "../components/DialogDudukkan";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { formatJamWib } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import { BATAS_LUNAS_LAMA_MENIT, menitSejakLunas } from "../lib/tagihan";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanMeja.css";

// Denah meja penerima tamu (FR-TBL-01..06): GET /tables + GET /sessions/active.
// Aksi: dudukkan tamu langsung (POST /sessions lewat DialogDudukkan), selesaikan kunjungan
// (PATCH /sessions/:id/finish, meja langsung kosong), tandai sudah bersih (PATCH /tables/:id/status, hanya untuk meja
// lama yang masih tercatat perlu dibersihkan).
// Real-time: meja:berubah (dikirim saat duduk, selesai, dan dibersihkan) -> data diambil ulang.

const SARING = [
  { nilai: "semua", label: "Semua" },
  { nilai: "kosong", label: "Kosong" },
  { nilai: "terisi", label: "Terisi" },
  { nilai: "perlu_dibersihkan", label: "Perlu dibersihkan" },
];

const LABEL_AREA = { indoor: "Indoor", saung: "Saung" };
const labelArea = (area) => LABEL_AREA[area] ?? area;

const LABEL_TAGIHAN = { belum_ada: "Belum dibuat", belum_lunas: "Belum lunas", lunas: "Lunas" };

/** Menit sejak duduk, dihitung di browser supaya tetap berjalan di antara pengambilan data */
const menitSejak = (waktu, sekarang) => Math.max(0, Math.floor((sekarang - new Date(waktu).getTime()) / 60_000));
// Selalu dalam menit, sama dengan halaman Kasir
const formatDurasi = (menit) => `${menit} mnt`;

export default function HalamanMeja() {
  const { tampilkan } = useToast();
  const [data, setData] = useState(null); // { items, ringkasan }
  const [kunjungan, setKunjungan] = useState(() => new Map()); // id kunjungan -> item GET /sessions/active
  const [galat, setGalat] = useState("");
  const [saring, setSaring] = useState("semua");
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [dudukkan, setDudukkan] = useState(null); // { mejaAwal } atau null
  const [idKunjunganDibuka, setIdKunjunganDibuka] = useState(null);
  const [sedangBersih, setSedangBersih] = useState(null); // id meja

  const muat = useCallback(async () => {
    try {
      const [resMeja, resKunjungan] = await Promise.all([api.get("/tables"), api.get("/sessions/active")]);
      setData(resMeja.data.data);
      setKunjungan(new Map(resKunjungan.data.data.items.map((k) => [k.id, k])));
      setSekarang(Date.now());
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  const muatSebentarLagi = useMuatOtomatis(muat);
  const tersambung = useSoketStaf(
    { "meja:berubah": muatSebentarLagi, "kunjungan:baru": muatSebentarLagi, "kunjungan:selesai": muatSebentarLagi },
    () => void muat(),
  );

  // Lama duduk di kartu meja bertambah sendiri tiap 30 detik
  useEffect(() => {
    const pewaktu = setInterval(() => setSekarang(Date.now()), 30_000);
    return () => clearInterval(pewaktu);
  }, []);

  async function tandaiBersih(meja) {
    setSedangBersih(meja.id);
    try {
      await api.patch(`/tables/${meja.id}/status`, { status: "kosong" });
      tampilkan(`${meja.nomor} siap dipakai`);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      await muat();
      setSedangBersih(null);
    }
  }

  function bukaMeja(meja) {
    if (meja.status === "kosong") setDudukkan({ mejaAwal: meja });
    else if (meja.status === "terisi" && meja.dining_session_id) setIdKunjunganDibuka(meja.dining_session_id);
    else if (meja.status === "perlu_dibersihkan") void tandaiBersih(meja);
  }

  const items = useMemo(() => data?.items ?? [], [data]);
  const nomorPerId = useMemo(() => new Map(items.map((m) => [m.id, m.nomor])), [items]);
  const perArea = useMemo(() => {
    const kelompok = new Map();
    for (const m of items) {
      if (!kelompok.has(m.area)) kelompok.set(m.area, []);
      kelompok.get(m.area).push(m);
    }
    return [...kelompok];
  }, [items]);

  const ringkasan = data?.ringkasan;
  const orangDuduk = [...kunjungan.values()].reduce((s, k) => s + k.jumlah_orang, 0);
  const dibuka = idKunjunganDibuka ? kunjungan.get(idKunjunganDibuka) : null;

  return (
    <KerangkaStaf
      judul="Meja"
      keterangan={
        <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
          {tersambung ? "Tersambung" : "Menyambungkan"}
        </span>
      }
      aksi={
        <button type="button" className="tombol tombol--garis" onClick={() => setDudukkan({ mejaAwal: null })}>
          <Ikon nama="tambah" />
          Dudukkan tamu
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

      <section className="ringkasan" aria-label="Ringkasan meja">
        <AngkaKartu label="Kosong" nilai={ringkasan?.kosong} sub={`dari ${ringkasan?.total ?? 0} meja`} />
        <AngkaKartu label="Terisi" nilai={ringkasan?.terisi} sub={`${orangDuduk} orang duduk`} />
        <AngkaKartu
          label="Perlu dibersihkan"
          nilai={ringkasan?.perlu_dibersihkan}
          sub="meja"
          perhatian={(ringkasan?.perlu_dibersihkan ?? 0) > 0}
        />
      </section>

      <div className="saring" role="group" aria-label="Tampilkan meja">
        {SARING.map(({ nilai, label }) => {
          const jumlah = nilai === "semua" ? ringkasan?.total : ringkasan?.[nilai];
          return (
            <button
              key={nilai}
              type="button"
              className="saring__pilihan"
              aria-pressed={saring === nilai}
              onClick={() => setSaring(nilai)}
            >
              {label}
              <span className="angka">{jumlah ?? "–"}</span>
            </button>
          );
        })}
      </div>

      {data === null ? (
        <div className="denah" aria-busy="true" aria-label="Memuat meja">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className="kerangka-muat" style={{ height: 92, borderRadius: 14 }} />
          ))}
        </div>
      ) : (
        perArea.map(([area, daftar]) => {
          const tampil = saring === "semua" ? daftar : daftar.filter((m) => m.status === saring);
          const kosong = daftar.filter((m) => m.status === "kosong").length;
          return (
            <section key={area} className="area" aria-labelledby={`area-${area}`}>
              <div className="bagian__kepala">
                <h2 id={`area-${area}`}>
                  {labelArea(area)}
                  <span className="bagian__hitung">
                    {daftar.length} meja · {kosong} kosong
                  </span>
                </h2>
              </div>
              {tampil.length === 0 ? (
                <Kosong judul="Tidak ada meja dengan status ini" />
              ) : (
                <div className="denah">
                  {tampil.map((m) => (
                    <KartuMeja
                      key={m.id}
                      meja={m}
                      kunjungan={m.dining_session_id ? kunjungan.get(m.dining_session_id) : null}
                      nomorUtama={m.gabung_dengan ? nomorPerId.get(m.gabung_dengan) : null}
                      sekarang={sekarang}
                      sibuk={sedangBersih === m.id}
                      onKetuk={() => bukaMeja(m)}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })
      )}

      {dudukkan && (
        <DialogDudukkan
          mejaAwal={dudukkan.mejaAwal}
          onTutup={() => setDudukkan(null)}
          onSelesai={(namaMeja) => {
            tampilkan(`Tamu didudukkan di ${namaMeja}`);
            setDudukkan(null);
            void muat();
          }}
        />
      )}

      {dibuka && (
        <DialogKunjungan
          kunjungan={dibuka}
          sekarang={sekarang}
          onTutup={() => setIdKunjunganDibuka(null)}
          onSelesai={(namaMeja) => {
            tampilkan(`Kunjungan ${namaMeja} selesai, meja sudah kosong`);
            setIdKunjunganDibuka(null);
            void muat();
          }}
        />
      )}
    </KerangkaStaf>
  );
}

function KartuMeja({ meja, kunjungan, nomorUtama, sekarang, sibuk, onKetuk }) {
  let keadaan;
  let aksi;
  let durasi = null;
  let menitLunas = null;
  if (meja.status === "kosong") {
    keadaan = "Kosong";
    aksi = "dudukkan tamu";
  } else if (meja.status === "perlu_dibersihkan") {
    keadaan = "Perlu dibersihkan";
    aksi = "tandai sudah bersih";
  } else if (nomorUtama) {
    keadaan = `Gabung ${nomorUtama}`;
    aksi = "lihat kunjungan";
  } else if (kunjungan) {
    keadaan = `${kunjungan.jumlah_orang} orang`;
    durasi = formatDurasi(menitSejak(kunjungan.waktu_duduk, sekarang));
    menitLunas = menitSejakLunas(kunjungan.waktu_lunas, sekarang);
    aksi = "lihat kunjungan";
  } else {
    keadaan = "Terisi";
    aksi = "lihat kunjungan";
  }

  // Sudah lunas lama tetapi belum diselesaikan: pengingat supaya meja tidak tertahan "terisi"
  const lunasLama = menitLunas !== null && menitLunas >= BATAS_LUNAS_LAMA_MENIT;
  const teksLunas = menitLunas === null ? null : lunasLama ? `Lunas ${menitLunas} mnt lalu` : "Lunas";

  return (
    <button
      type="button"
      className={
        `kartu-meja kartu-meja--${meja.status}` + (nomorUtama ? " kartu-meja--gabung" : "") + (lunasLama ? " kartu-meja--lunas-lama" : "")
      }
      onClick={onKetuk}
      disabled={sibuk}
      aria-label={`${meja.nomor}, ${meja.kapasitas} kursi, ${keadaan}${durasi ? `, duduk ${durasi}` : ""}${teksLunas ? `, ${teksLunas}` : ""}. Ketuk untuk ${aksi}`}
    >
      <span className="kartu-meja__atas">
        <span className="kartu-meja__nomor">{meja.nomor}</span>
        <span className="kartu-meja__kursi angka">
          <Ikon nama="orang" ukuran={14} />
          {meja.kapasitas}
        </span>
      </span>
      <span className="kartu-meja__keadaan angka">
        {sibuk && <span className="spinner" aria-hidden="true" />}
        {keadaan}
      </span>
      {durasi && (
        <span className="kartu-meja__durasi angka">
          <Ikon nama="jam" ukuran={13} />
          {durasi}
        </span>
      )}
      {teksLunas && (
        <span className={lunasLama ? "kartu-meja__petunjuk angka" : "kartu-meja__lunas"}>{teksLunas}</span>
      )}
      {meja.status === "perlu_dibersihkan" && !sibuk && <span className="kartu-meja__petunjuk">Ketuk jika sudah bersih</span>}
    </button>
  );
}

function DialogKunjungan({ kunjungan, sekarang, onTutup, onSelesai }) {
  const [sedangKirim, setSedangKirim] = useState(false);
  const [galat, setGalat] = useState("");
  const namaMeja = kunjungan.meja.map((m) => m.nomor).join(" + ");
  const perluLunas = kunjungan.jumlah_pesanan > 0 && kunjungan.status_tagihan !== "lunas";
  const menitLunas = menitSejakLunas(kunjungan.waktu_lunas, sekarang);

  async function selesaikan() {
    setSedangKirim(true);
    setGalat("");
    try {
      await api.patch(`/sessions/${kunjungan.id}/finish`);
      onSelesai(namaMeja);
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedangKirim(false);
    }
  }

  return (
    <Dialog
      judul={`Kunjungan ${namaMeja}`}
      keterangan={`${kunjungan.jumlah_orang} orang · duduk pukul ${formatJamWib(kunjungan.waktu_duduk)}`}
      onTutup={onTutup}
      kaki={
        <div className="dialog__tombol">
          <button type="button" className="tombol tombol--garis tombol--besar" onClick={onTutup}>
            Tutup
          </button>
          <button
            type="button"
            className="tombol tombol--utama tombol--besar"
            onClick={selesaikan}
            disabled={sedangKirim}
          >
            {sedangKirim && <span className="spinner" aria-hidden="true" />}
            {sedangKirim ? "Menyimpan" : "Selesaikan"}
          </button>
        </div>
      }
    >
      <dl className="rincian-kunjungan">
        <div>
          <dt>Lama duduk</dt>
          <dd className="angka">{formatDurasi(menitSejak(kunjungan.waktu_duduk, sekarang))}</dd>
        </div>
        <div>
          <dt>Pesanan</dt>
          <dd className="angka">{kunjungan.jumlah_pesanan}</dd>
        </div>
        <div>
          {/* Tamu memasukkan PIN ini setelah scan QR meja untuk memesan dari HP (K3) */}
          <dt>PIN meja</dt>
          <dd className="angka">{kunjungan.pin}</dd>
        </div>
        <div>
          <dt>Tagihan</dt>
          <dd>
            <span className={`tag tag--tagihan-${kunjungan.status_tagihan}`}>
              {LABEL_TAGIHAN[kunjungan.status_tagihan] ?? kunjungan.status_tagihan}
            </span>
            {menitLunas !== null && <span className="teks-redup angka"> {menitLunas} mnt lalu</span>}
          </dd>
        </div>
      </dl>

      <p className={"catatan-selesai" + (perluLunas ? " catatan-selesai--perhatian" : "")}>
        <Ikon nama={perluLunas ? "peringatan" : "info"} />
        <span>
          {perluLunas
            ? "Ada pesanan yang belum lunas. Kunjungan baru bisa diselesaikan setelah tagihan dibayar di kasir."
            : "Setelah diselesaikan, semua mejanya langsung kosong dan bisa dipakai tamu berikutnya. Link pesanan tamu tidak bisa dipakai memesan lagi."}
        </span>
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
