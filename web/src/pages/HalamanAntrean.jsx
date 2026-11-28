import { useCallback, useEffect, useRef, useState } from "react";
import DialogDudukkan from "../components/DialogDudukkan";
import DialogKonfirmasi from "../components/DialogKonfirmasi";
import FormTambahAntrean from "../components/FormTambahAntrean";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import NomorTiket from "../components/NomorTiket";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import { PESAN_SESI_BERAKHIR, buatSoketStaf } from "../lib/socket";
import "./HalamanAntrean.css";

// Dashboard antrean penerima tamu (HP, tablet, laptop).
// Data: GET /queue + GET /tables. Aksi: PATCH /queue/:id/status, POST /sessions (lewat DialogDudukkan),
// POST /queue (FormTambahAntrean). Real-time: event antrean:berubah / meja:berubah -> data diambil ulang.
// Antrean yang tidak datang dalam batas toleransi dilewati otomatis oleh backend (pengecek berkala).

const KAPASITAS_MEJA_TERBESAR = 6;
const AMBIL_ULANG_MS = 30_000; // cadangan kalau sambungan real-time putus
const SOROT_BARU_MS = 1600;
const SISA_HAMPIR_DETIK = 60;

function formatTanggalJam(tanggal) {
  const hari = tanggal.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long" });
  const jam = tanggal.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
  return `${hari}, ${jam}`;
}

const formatDetik = (detik) => `${Math.floor(detik / 60)}:${String(detik % 60).padStart(2, "0")}`;
const lamaMenunggu = (menit) => (menit < 1 ? "<1 mnt" : `${menit} mnt`);

/** Lama toleransi panggil (detik) dari data backend, dibulatkan ke menit agar selisih jam HP tidak terasa */
function totalToleransi(item, dimuatPada) {
  if (!item.waktu_dipanggil || item.sisa_detik_toleransi == null) return null;
  const detik = item.sisa_detik_toleransi + (dimuatPada - new Date(item.waktu_dipanggil).getTime()) / 1000;
  return Math.max(60, Math.round(detik / 60) * 60);
}

export default function HalamanAntrean() {
  const { tandaiSesiBerakhir, cekSesi } = useAuth();
  const { tampilkan } = useToast();
  const [antrean, setAntrean] = useState(null); // { items, ringkasan }
  const [meja, setMeja] = useState(null); // ringkasan meja
  const [dimuatPada, setDimuatPada] = useState(() => Date.now());
  const [sekarang, setSekarang] = useState(() => Date.now());
  const [galat, setGalat] = useState("");
  const [tersambung, setTersambung] = useState(false);
  const [sedangProses, setSedangProses] = useState(null); // id antrean yang sedang diproses
  const [formTerbuka, setFormTerbuka] = useState(false);
  const [dialog, setDialog] = useState(null); // { antrean, sebagian }
  const [konfirmasi, setKonfirmasi] = useState(null); // antrean yang akan ditandai tidak hadir
  const [cari, setCari] = useState("");
  const [idBaru, setIdBaru] = useState(() => new Set());
  const jedaMuat = useRef(null);
  const idDikenal = useRef(null);
  const jedaSorot = useRef(null);

  const muat = useCallback(async () => {
    try {
      const [resAntrean, resMeja] = await Promise.all([api.get("/queue"), api.get("/tables")]);
      const data = resAntrean.data.data;
      // Antrean yang baru muncul sejak pengambilan sebelumnya disorot sekali
      const ids = new Set(data.items.map((i) => i.id));
      if (idDikenal.current) {
        const baru = [...ids].filter((id) => !idDikenal.current.has(id));
        if (baru.length > 0) {
          setIdBaru(new Set(baru));
          clearTimeout(jedaSorot.current);
          jedaSorot.current = setTimeout(() => setIdBaru(new Set()), SOROT_BARU_MS);
        }
      }
      idDikenal.current = ids;
      setAntrean(data);
      setMeja(resMeja.data.data.ringkasan);
      setDimuatPada(Date.now());
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  // Banyak kabar berdekatan (misalnya 3 meja berubah sekaligus) cukup diambil ulang sekali
  const muatSebentarLagi = useCallback(() => {
    clearTimeout(jedaMuat.current);
    jedaMuat.current = setTimeout(() => void muat(), 300);
  }, [muat]);

  // Real-time + ambil ulang berkala sebagai cadangan
  useEffect(() => {
    const socket = buatSoketStaf();
    let jedaSambung;

    socket.on("connect", () => {
      setTersambung(true);
      void muat(); // kabar yang terlewat selama terputus tidak dikirim ulang
    });
    socket.on("disconnect", (alasan) => {
      setTersambung(false);
      if (alasan === "io server disconnect") void cekSesi(); // tiket kedaluwarsa saat tersambung
    });
    socket.on("connect_error", (err) => {
      setTersambung(false);
      if (err.message === PESAN_SESI_BERAKHIR) tandaiSesiBerakhir();
      else jedaSambung = setTimeout(() => socket.connect(), 3000);
    });
    socket.on("antrean:berubah", muatSebentarLagi);
    socket.on("meja:berubah", muatSebentarLagi);
    socket.connect();

    const pertama = setTimeout(() => void muat(), 0);
    const pewaktu = setInterval(() => void muat(), AMBIL_ULANG_MS);
    const detik = setInterval(() => setSekarang(Date.now()), 1000);

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      clearTimeout(jedaSambung);
      clearTimeout(pertama);
      clearTimeout(jedaMuat.current);
      clearTimeout(jedaSorot.current);
      clearInterval(pewaktu);
      clearInterval(detik);
    };
  }, [muat, muatSebentarLagi, cekSesi, tandaiSesiBerakhir]);

  async function ubahStatus(item, status, pesanSukses) {
    setSedangProses(item.id);
    try {
      await api.patch(`/queue/${item.id}/status`, { status });
      tampilkan(pesanSukses);
    } catch (error) {
      tampilkan(getErrorMessage(error), "galat");
    } finally {
      await muat();
      setSedangProses(null);
    }
  }

  const items = antrean?.items ?? [];
  const dipanggil = items.filter((i) => i.status === "dipanggil");
  const hadirSebagian = items.filter((i) => i.status === "hadir_sebagian");
  const menunggu = items.filter((i) => i.status === "menunggu");
  const kataCari = cari.trim().toLowerCase();
  const menungguTampil = kataCari
    ? menunggu.filter((i) => i.nama.toLowerCase().includes(kataCari) || i.nomor.toLowerCase().includes(kataCari))
    : menunggu;
  const berlalu = Math.floor((sekarang - dimuatPada) / 1000);
  const sudahMuat = antrean !== null;

  return (
    <KerangkaStaf
      judul="Antrean"
      keterangan={
        <>
          <span className="angka">{formatTanggalJam(new Date(sekarang))}</span>
          <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
            {tersambung ? "Tersambung" : "Menyambungkan"}
          </span>
        </>
      }
      aksi={
        <button type="button" className="tombol tombol--garis" onClick={() => setFormTerbuka(true)}>
          <Ikon nama="tambah" />
          Tambah antrean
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

      <section className="ringkasan" aria-label="Ringkasan saat ini">
        <Angka label="Grup menunggu" nilai={antrean?.ringkasan.menunggu} sub={`${antrean?.ringkasan.total_orang_menunggu ?? 0} orang`} />
        <Angka label="Meja kosong" nilai={meja?.kosong} sub={`dari ${meja?.total ?? 0} meja`} />
        <Angka
          label="Perlu dibersihkan"
          nilai={meja?.perlu_dibersihkan}
          sub="meja"
          perhatian={(meja?.perlu_dibersihkan ?? 0) > 0}
        />
      </section>

      <div className="dasbor">
        <div className="dasbor__kiri">
          <section aria-labelledby="judul-dipanggil">
            <div className="bagian__kepala">
              <h2 id="judul-dipanggil">
                Sedang dipanggil <span className="bagian__hitung">{dipanggil.length}</span>
              </h2>
            </div>
            {dipanggil.length === 0 ? (
              <Kosong judul="Belum ada yang dipanggil">Tekan Panggil pada antrean berikutnya</Kosong>
            ) : (
              <div className="dasbor__tumpuk">
                {dipanggil.map((item) => (
                  <KartuPanggil
                    key={item.id}
                    item={item}
                    sisa={Math.max(0, (item.sisa_detik_toleransi ?? 0) - berlalu)}
                    total={totalToleransi(item, dimuatPada)}
                    sibuk={sedangProses === item.id}
                    onHadir={() => setDialog({ antrean: item, sebagian: false })}
                    onSebagian={() => setDialog({ antrean: item, sebagian: true })}
                    onTidakHadir={() => setKonfirmasi(item)}
                    onBatalPanggil={() => ubahStatus(item, "menunggu", `Panggilan ${item.nomor} dibatalkan`)}
                  />
                ))}
              </div>
            )}
          </section>

          {hadirSebagian.length > 0 && (
            <section aria-labelledby="judul-sebagian">
              <div className="bagian__kepala">
                <h2 id="judul-sebagian">
                  Menunggu sisa rombongan <span className="bagian__hitung">{hadirSebagian.length}</span>
                </h2>
              </div>
              <ul className="daftar">
                {hadirSebagian.map((item) => (
                  <li key={item.id} className="baris">
                    <NomorTiket nomor={item.nomor} />
                    <div className="baris__isi">
                      <p className="baris__nama" title={item.nama}>
                        {item.nama}
                      </p>
                      <p className="baris__meta angka">
                        {item.jumlah_hadir} dari {item.jumlah_orang} orang sudah duduk
                      </p>
                    </div>
                    <button
                      type="button"
                      className="tombol tombol--garis baris__aksi"
                      onClick={() => ubahStatus(item, "duduk", `Rombongan ${item.nomor} sudah lengkap`)}
                      disabled={sedangProses === item.id}
                    >
                      Sisa datang
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <section className="dasbor__kanan" aria-labelledby="judul-berikutnya">
          <div className="bagian__kepala">
            <h2 id="judul-berikutnya">
              Berikutnya <span className="bagian__hitung">{menunggu.length}</span>
            </h2>
            <p className="teks-redup">Walk-in dulu, lalu booking</p>
          </div>

          {menunggu.length > 0 && (
            <label className="cari">
              <Ikon nama="cari" />
              <span className="tak-terlihat">Cari antrean berikutnya</span>
              <input
                type="search"
                value={cari}
                onChange={(e) => setCari(e.target.value)}
                placeholder="Cari nama atau nomor"
                autoComplete="off"
              />
            </label>
          )}

          {!sudahMuat ? (
            <BarisMuat />
          ) : menunggu.length === 0 ? (
            <Kosong judul="Tidak ada antrean yang menunggu">Antrean baru muncul di sini secara otomatis</Kosong>
          ) : menungguTampil.length === 0 ? (
            <Kosong judul="Tidak ada yang cocok">Coba nama atau nomor lain</Kosong>
          ) : (
            <ul className="daftar">
              {menungguTampil.map((item) => (
                <li key={item.id} className={"baris baris--posisi" + (idBaru.has(item.id) ? " baris--baru" : "")}>
                  <span className="baris__posisi angka" title="Posisi">
                    {item.posisi}
                  </span>
                  <NomorTiket nomor={item.nomor} />
                  <div className="baris__isi">
                    <p className="baris__nama" title={item.nama}>
                      {item.nama}
                    </p>
                    <p className="baris__meta">
                      <span className="angka">{item.jumlah_orang} orang</span>
                      <span className="baris__tunggu angka" title={`Menunggu ${lamaMenunggu(item.menunggu_menit)}`}>
                        <Ikon nama="jam" ukuran={16} />
                        <span className="tak-terlihat">menunggu </span>
                        {lamaMenunggu(item.menunggu_menit)}
                      </span>
                      {item.sumber === "booking" && <span className="tag">booking</span>}
                      {item.jumlah_orang > KAPASITAS_MEJA_TERBESAR && <span className="tag">gabung meja</span>}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="tombol tombol--garis baris__aksi"
                    onClick={() => ubahStatus(item, "dipanggil", `${item.nomor} dipanggil`)}
                    disabled={sedangProses === item.id}
                  >
                    {sedangProses === item.id && <span className="spinner" aria-hidden="true" />}
                    Panggil
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {formTerbuka && (
        <FormTambahAntrean
          onTutup={() => setFormTerbuka(false)}
          onBerhasil={(hasil) => {
            tampilkan(`${hasil.nomor} masuk antrean`);
            muatSebentarLagi();
          }}
        />
      )}

      {dialog && (
        <DialogDudukkan
          antrean={dialog.antrean}
          sebagian={dialog.sebagian}
          onTutup={() => setDialog(null)}
          onSelesai={(namaMeja) => {
            tampilkan(`${dialog.antrean.nomor} didudukkan di ${namaMeja}`);
            setDialog(null);
            void muat();
          }}
        />
      )}

      {konfirmasi && (
        <DialogKonfirmasi
          judul={`Tandai ${konfirmasi.nomor} tidak hadir?`}
          pesan={`Antrean ${konfirmasi.nama} dilewati dan tidak bisa dipanggil lagi. Pelanggan perlu daftar ulang.`}
          labelSetuju="Tandai tidak hadir"
          bahaya
          onSetuju={async () => {
            await ubahStatus(konfirmasi, "dilewati", `${konfirmasi.nomor} ditandai tidak hadir`);
            setKonfirmasi(null);
          }}
          onTutup={() => setKonfirmasi(null)}
        />
      )}
    </KerangkaStaf>
  );
}

function Angka({ label, nilai, sub, perhatian = false }) {
  return (
    <div className="kartu angka-kartu">
      <p className={"angka-kartu__label" + (perhatian ? " angka-kartu__label--perhatian" : "")}>{label}</p>
      <p className="angka-kartu__nilai angka">{nilai ?? "–"}</p>
      <p className="angka-kartu__sub angka">{sub}</p>
    </div>
  );
}

function KartuPanggil({ item, sisa, total, sibuk, onHadir, onSebagian, onTidakHadir, onBatalPanggil }) {
  const habis = sisa === 0;
  const hampir = sisa <= SISA_HAMPIR_DETIK;
  const porsi = total ? Math.min(1, sisa / total) : null;

  return (
    <article className={"kartu panggil muncul" + (hampir ? " panggil--hampir" : "")} aria-label={`Antrean ${item.nomor}`}>
      <div className="panggil__atas">
        <NomorTiket nomor={item.nomor} ukuran="sedang" />
        <div className="panggil__siapa">
          <p className="panggil__nama">{item.nama}</p>
          <p className="panggil__meta">
            <span className="angka">{item.jumlah_orang} orang</span>
            {item.sumber === "booking" && <span className="tag">booking</span>}
          </p>
        </div>
        <div className="panggil__waktu">
          <p className="panggil__sisa angka">{formatDetik(sisa)}</p>
          <p className="teks-redup">{habis ? "waktu habis" : "sisa waktu hadir"}</p>
        </div>
      </div>

      {porsi !== null && (
        <div
          className="panggil__bar"
          role="progressbar"
          aria-label="Sisa waktu hadir"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={sisa}
          aria-valuetext={`${formatDetik(sisa)} tersisa`}
        >
          <span style={{ transform: `scaleX(${porsi})` }} />
        </div>
      )}
      {habis && <p className="panggil__catatan teks-redup">Akan dilewati otomatis sebentar lagi</p>}

      <div className="panggil__aksi">
        <button type="button" className="tombol tombol--utama tombol--besar panggil__hadir" onClick={onHadir} disabled={sibuk}>
          <Ikon nama="centang" />
          Hadir
        </button>
        <button type="button" className="tombol tombol--garis" onClick={onSebagian} disabled={sibuk || item.jumlah_orang < 2}>
          Hadir sebagian
        </button>
        <button type="button" className="tombol tombol--garis" onClick={onTidakHadir} disabled={sibuk}>
          Tidak hadir
        </button>
      </div>

      <div className="panggil__tautan">
        <a className="tautan" href={item.link_wa_pelanggan} target="_blank" rel="noreferrer">
          <Ikon nama="pesan" />
          Kabari via WhatsApp
        </a>
        <button type="button" className="tautan tautan--netral" onClick={onBatalPanggil} disabled={sibuk}>
          Batal panggil
        </button>
      </div>
    </article>
  );
}

function Kosong({ judul, children }) {
  return (
    <div className="kosong">
      <p className="kosong__judul">{judul}</p>
      {children && <p className="teks-redup">{children}</p>}
    </div>
  );
}

function BarisMuat() {
  return (
    <ul className="daftar" aria-busy="true" aria-label="Memuat antrean">
      {[0, 1, 2].map((i) => (
        <li key={i} className="baris baris--posisi">
          <span className="kerangka-muat" style={{ width: 16, height: 16 }} />
          <span className="kerangka-muat" style={{ width: 68, height: 32 }} />
          <span className="baris__isi">
            <span className="kerangka-muat" style={{ width: "60%", height: 16 }} />
            <span className="kerangka-muat" style={{ width: "40%", height: 12, marginTop: 8 }} />
          </span>
          <span className="kerangka-muat" style={{ width: 80, height: 40 }} />
        </li>
      ))}
    </ul>
  );
}
