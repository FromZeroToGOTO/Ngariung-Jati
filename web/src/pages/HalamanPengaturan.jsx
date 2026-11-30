import { useCallback, useEffect, useMemo, useState } from "react";
import Dialog from "../components/Dialog";
import Ikon from "../components/Ikon";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { api, getErrorMessage } from "../lib/api";
import "./HalamanPengaturan.css";

// Pengaturan restoran (manager): GET /settings, ubah lewat PATCH /settings/:kunci satu per satu (kontrak K).
// Aturan di sini sama dengan backend (api/src/services/settings.service.js) supaya kesalahan langsung terlihat;
// backend tetap memeriksa ulang. Hanya pengaturan yang berubah yang dikirim.

const KELOMPOK = [
  {
    judul: "Restoran",
    ikon: "jam",
    isian: [
      { kunci: "restoran.jam_buka", label: "Jam buka", jenis: "jam", bantuan: "Pendaftaran antrean hanya bisa di antara jam buka dan jam tutup" },
      { kunci: "restoran.jam_tutup", label: "Jam tutup", jenis: "jam" },
      {
        kunci: "restoran.wa_outlet",
        label: "Nomor WhatsApp outlet",
        jenis: "wa",
        bantuan: "Untuk tombol \"Hubungi restoran\" di halaman pelanggan. Boleh ditulis 0813..., disimpan sebagai 62813...",
      },
    ],
  },
  {
    judul: "Antrean",
    ikon: "tiket",
    isian: [
      {
        kunci: "antrean.toleransi_panggil_menit",
        label: "Toleransi setelah dipanggil",
        jenis: "angka",
        min: 1,
        max: 30,
        satuan: "menit",
        bantuan: "Pelanggan yang tidak datang dalam waktu ini setelah dipanggil otomatis dilewati",
      },
    ],
  },
  {
    judul: "Booking",
    ikon: "kalender",
    isian: [
      { kunci: "booking.jam_mulai", label: "Jam booking paling awal", jenis: "jam", bantuan: "Harus di dalam jam buka restoran" },
      { kunci: "booking.jam_akhir", label: "Jam booking paling akhir", jenis: "jam", bantuan: "Harus sebelum jam tutup restoran" },
      {
        kunci: "booking.maks_per_hari",
        label: "Kuota booking per hari",
        jenis: "angka",
        min: 0,
        max: 50,
        satuan: "rombongan",
        bantuan: "Booking yang batal tidak dihitung. Isi 0 untuk menutup booking",
      },
      { kunci: "booking.min_jam_sebelum", label: "Paling lambat booking", jenis: "angka", min: 0, max: 72, satuan: "jam sebelum datang" },
      { kunci: "booking.maks_hari_ke_depan", label: "Paling jauh booking", jenis: "angka", min: 1, max: 60, satuan: "hari ke depan" },
      {
        kunci: "booking.toleransi_telat_menit",
        label: "Toleransi telat",
        jenis: "angka",
        min: 5,
        max: 60,
        satuan: "menit",
        bantuan: "Lewat dari ini setelah jam booking, booking dibatalkan otomatis",
      },
    ],
  },
  {
    judul: "Dapur",
    ikon: "lonceng",
    isian: [
      {
        kunci: "dapur.batas_terlambat_menit",
        label: "Batas pesanan terlambat",
        jenis: "angka",
        min: 10,
        max: 120,
        satuan: "menit",
        bantuan: "Pesanan yang belum siap lebih lama dari ini ditandai merah di Kitchen Display",
      },
    ],
  },
  {
    judul: "Tagihan",
    ikon: "struk",
    isian: [
      {
        kunci: "tagihan.pajak_persen",
        label: "Pajak",
        jenis: "angka",
        min: 0,
        max: 25,
        satuan: "persen",
        bantuan: "Ditambahkan di atas harga menu pada tagihan baru. 0 = tanpa pajak. Tagihan yang sudah ada tidak berubah",
      },
    ],
  },
];

const SEMUA_ISIAN = KELOMPOK.flatMap((k) => k.isian);
const ATURAN = Object.fromEntries(SEMUA_ISIAN.map((i) => [i.kunci, i]));
const KUNCI_JAM = ["restoran.jam_buka", "restoran.jam_tutup", "booking.jam_mulai", "booking.jam_akhir"];
const POLA_JAM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Nilai isian (teks di form) -> nilai yang dikirim ke backend */
function keNilai(kunci, teks) {
  const aturan = ATURAN[kunci];
  if (aturan.jenis === "angka") return Number(teks);
  if (aturan.jenis === "wa") {
    let nomor = teks.replace(/[\s-]/g, "");
    if (nomor.startsWith("+")) nomor = nomor.slice(1);
    if (nomor.startsWith("0")) nomor = `62${nomor.slice(1)}`;
    return nomor;
  }
  return teks;
}

/** Pemeriksaan satu isian (aturan sama dengan backend). Mengembalikan pesan atau null */
function periksaSatu(kunci, teks) {
  const a = ATURAN[kunci];
  if (a.jenis === "angka") {
    if (!/^\d+$/.test(teks.trim())) return `${a.label} harus bilangan bulat`;
    const n = Number(teks);
    if (n < a.min || n > a.max) return `Isi ${a.min}–${a.max} ${a.satuan}`;
    return null;
  }
  if (a.jenis === "jam") return POLA_JAM.test(teks) ? null : "Format jam HH:MM, contoh 09:00";
  return /^62\d{8,13}$/.test(keNilai(kunci, teks)) ? null : "Nomor diawali 0 atau 62, berisi 10–15 angka";
}

/** Aturan urutan empat jam (sama dengan backend). Mengembalikan { kunci, pesan } yang salah, atau null */
function periksaJam(jam) {
  const buka = jam["restoran.jam_buka"];
  const tutup = jam["restoran.jam_tutup"];
  const mulai = jam["booking.jam_mulai"];
  const akhir = jam["booking.jam_akhir"];
  if (!(buka < tutup)) return { kunci: "restoran.jam_tutup", pesan: "Jam tutup harus setelah jam buka" };
  if (!(mulai <= akhir)) return { kunci: "booking.jam_akhir", pesan: "Tidak boleh sebelum jam booking paling awal" };
  if (!(buka <= mulai)) return { kunci: "booking.jam_mulai", pesan: `Tidak boleh sebelum jam buka (${buka})` };
  if (!(akhir < tutup)) return { kunci: "booking.jam_akhir", pesan: `Harus sebelum jam tutup (${tutup})` };
  return null;
}

/** Semua urutan dari daftar (paling banyak 4 jam = 24 urutan) */
function semuaUrutan(daftar) {
  if (daftar.length <= 1) return [daftar];
  return daftar.flatMap((x, i) => semuaUrutan([...daftar.slice(0, i), ...daftar.slice(i + 1)]).map((sisa) => [x, ...sisa]));
}

/**
 * Backend memeriksa urutan jam setiap kali SATU jam disimpan. Cari urutan simpan yang setiap langkahnya tetap sah.
 * Contoh: jam buka dan jam booking sama-sama dimajukan ke 07:00 -> jam buka harus disimpan dulu.
 */
function urutanSimpanJam(tersimpan, jamBerubah) {
  for (const urutan of semuaUrutan(jamBerubah.map((j) => j.kunci))) {
    const jam = { ...tersimpan };
    const aman = urutan.every((kunci) => {
      jam[kunci] = jamBerubah.find((j) => j.kunci === kunci).nilai;
      return periksaJam(jam) === null;
    });
    if (aman) return urutan;
  }
  return jamBerubah.map((j) => j.kunci); // tidak ada urutan aman (seharusnya sudah tertangkap pemeriksaan)
}

const formatWaktu = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export default function HalamanPengaturan() {
  const { tampilkan } = useToast();
  const [data, setData] = useState(null); // { kunci: { nilai, diubah_oleh, updated_at } }
  const [isian, setIsian] = useState({});
  const [galat, setGalat] = useState({});
  const [galatMuat, setGalatMuat] = useState("");
  const [pesan, setPesan] = useState("");
  const [sedang, setSedang] = useState(false);
  const [konfirmasi, setKonfirmasi] = useState(null); // daftar peringatan sebelum simpan

  const terapkan = useCallback((items) => {
    const peta = Object.fromEntries(items.map((i) => [i.kunci, i]));
    setData(peta);
    setIsian(Object.fromEntries(SEMUA_ISIAN.filter((i) => peta[i.kunci]).map((i) => [i.kunci, String(peta[i.kunci].nilai)])));
  }, []);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/settings");
      terapkan(res.data.items);
      setGalatMuat("");
    } catch (error) {
      setGalatMuat(getErrorMessage(error));
    }
  }, [terapkan]);

  // Dimuat sekali saat halaman dibuka (setTimeout: setState tidak terjadi langsung di dalam efek, pola sama
  // dengan useMuatOtomatis). Tidak dimuat ulang berkala supaya isian yang sedang diketik tidak tertimpa
  useEffect(() => {
    const pewaktu = setTimeout(() => void muat(), 0);
    return () => clearTimeout(pewaktu);
  }, [muat]);

  /** Pengaturan yang berbeda dari yang tersimpan: [{ kunci, nilai }] */
  const ubahan = useMemo(() => {
    if (!data) return [];
    return Object.entries(isian)
      .filter(([kunci, teks]) => String(data[kunci]?.nilai) !== teks)
      .map(([kunci, teks]) => ({ kunci, nilai: keNilai(kunci, teks) }));
  }, [data, isian]);

  function ubah(kunci, teks) {
    setIsian((lama) => ({ ...lama, [kunci]: teks }));
    setGalat((lama) => ({ ...lama, [kunci]: undefined }));
    setPesan("");
  }

  function periksaSemua() {
    const galatBaru = {};
    for (const [kunci, teks] of Object.entries(isian)) {
      const p = periksaSatu(kunci, teks);
      if (p) galatBaru[kunci] = p;
    }
    if (KUNCI_JAM.every((k) => !galatBaru[k] && isian[k] !== undefined)) {
      const salah = periksaJam(Object.fromEntries(KUNCI_JAM.map((k) => [k, isian[k]])));
      if (salah) galatBaru[salah.kunci] = salah.pesan;
    }
    return galatBaru;
  }

  function mintaSimpan() {
    const galatBaru = periksaSemua();
    setGalat(galatBaru);
    if (Object.keys(galatBaru).length > 0) {
      setPesan("Periksa lagi isian yang ditandai merah");
      return;
    }
    // Perubahan yang berdampak langsung ke pelanggan: minta konfirmasi dulu
    const peringatan = [];
    if (ubahan.some((u) => u.kunci === "booking.maks_per_hari" && u.nilai === 0)) {
      peringatan.push("Kuota booking 0: pelanggan tidak bisa booking sama sekali sampai kuotanya diubah lagi.");
    }
    if (ubahan.some((u) => u.kunci === "restoran.jam_buka" || u.kunci === "restoran.jam_tutup")) {
      peringatan.push(
        `Jam buka berubah menjadi ${isian["restoran.jam_buka"]}–${isian["restoran.jam_tutup"]} WIB dan langsung berlaku: pendaftaran antrean di luar jam ini ditolak.`,
      );
    }
    if (peringatan.length > 0) setKonfirmasi(peringatan);
    else void simpan();
  }

  async function simpan() {
    setKonfirmasi(null);
    setSedang(true);
    setPesan("");
    const tersimpanJam = Object.fromEntries(KUNCI_JAM.map((k) => [k, String(data[k]?.nilai)]));
    const jamBerubah = ubahan.filter((u) => KUNCI_JAM.includes(u.kunci));
    const urutan = [
      ...urutanSimpanJam(tersimpanJam, jamBerubah),
      ...ubahan.filter((u) => !KUNCI_JAM.includes(u.kunci)).map((u) => u.kunci),
    ];

    let berhasil = 0;
    for (const kunci of urutan) {
      const { nilai } = ubahan.find((u) => u.kunci === kunci);
      try {
        await api.patch(`/settings/${encodeURIComponent(kunci)}`, { nilai });
        berhasil += 1;
      } catch (error) {
        const pesanGalat = error.response?.data?.errors?.[0]?.message ?? getErrorMessage(error);
        setGalat({ [kunci]: pesanGalat });
        setPesan(
          berhasil > 0
            ? `${berhasil} pengaturan tersimpan, tetapi "${ATURAN[kunci].label}" gagal: ${pesanGalat}`
            : `"${ATURAN[kunci].label}" gagal disimpan: ${pesanGalat}`,
        );
        // Muat ulang: yang sudah tersimpan jadi patokan baru, isian yang belum tersimpan tetap
        try {
          const { data: res } = await api.get("/settings");
          setData(Object.fromEntries(res.data.items.map((i) => [i.kunci, i])));
        } catch {
          /* tetap pakai data lama */
        }
        setSedang(false);
        return;
      }
    }
    tampilkan(`${berhasil} pengaturan disimpan`);
    await muat();
    setSedang(false);
  }

  function batalkan() {
    if (!data) return;
    setIsian(Object.fromEntries(Object.keys(isian).map((k) => [k, String(data[k].nilai)])));
    setGalat({});
    setPesan("");
  }

  return (
    <KerangkaStaf judul="Pengaturan" keterangan={<span>Aturan restoran, berlaku langsung setelah disimpan</span>}>
      {galatMuat && (
        <div className="pesan-error dasbor__galat" role="alert">
          <Ikon nama="peringatan" />
          <span>{galatMuat}</span>
          <button type="button" className="tautan" onClick={() => void muat()}>
            Coba lagi
          </button>
        </div>
      )}

      {!data && !galatMuat && (
        <p className="memeriksa" role="status">
          <span className="spinner" aria-hidden="true" />
          Memuat pengaturan
        </p>
      )}

      {data && (
        <form
          className="pengaturan"
          onSubmit={(e) => {
            e.preventDefault();
            mintaSimpan();
          }}
          noValidate
        >
          {KELOMPOK.map((kelompok) => (
            <section key={kelompok.judul} className="kartu pengaturan__kelompok" aria-labelledby={`judul-${kelompok.judul}`}>
              <h2 id={`judul-${kelompok.judul}`} className="pengaturan__judul">
                <Ikon nama={kelompok.ikon} />
                {kelompok.judul}
              </h2>
              <div className="pengaturan__isian">
                {kelompok.isian
                  .filter((a) => data[a.kunci])
                  .map((a) => (
                    <IsianPengaturan
                      key={a.kunci}
                      aturan={a}
                      teks={isian[a.kunci] ?? ""}
                      tersimpan={data[a.kunci]}
                      galat={galat[a.kunci]}
                      berubah={ubahan.some((u) => u.kunci === a.kunci)}
                      nonaktif={sedang}
                      onUbah={(teks) => ubah(a.kunci, teks)}
                    />
                  ))}
              </div>
            </section>
          ))}

          <div className={"pengaturan__simpan" + (ubahan.length > 0 ? " pengaturan__simpan--aktif" : "")}>
            {pesan ? (
              <p className="pesan-error" role="alert">
                <Ikon nama="peringatan" />
                <span>{pesan}</span>
              </p>
            ) : (
              <p className="pengaturan__info" aria-live="polite">
                {ubahan.length > 0 ? `${ubahan.length} pengaturan belum disimpan` : "Tidak ada perubahan"}
              </p>
            )}
            <div className="pengaturan__tombol">
              <button type="button" className="tombol tombol--garis" onClick={batalkan} disabled={sedang || ubahan.length === 0}>
                Batalkan perubahan
              </button>
              <button type="submit" className="tombol tombol--utama" disabled={sedang || ubahan.length === 0}>
                {sedang && <span className="spinner" aria-hidden="true" />}
                {sedang ? "Menyimpan" : "Simpan"}
              </button>
            </div>
          </div>
        </form>
      )}

      {konfirmasi && (
        <Dialog
          judul="Simpan pengaturan?"
          keterangan="Perubahan ini langsung terasa oleh pelanggan"
          onTutup={() => setKonfirmasi(null)}
          lebar="480px"
          kaki={
            <div className="dialog__tombol">
              <button type="button" className="tombol tombol--garis" onClick={() => setKonfirmasi(null)}>
                Periksa lagi
              </button>
              <button type="button" className="tombol tombol--utama" onClick={() => void simpan()}>
                Ya, simpan
              </button>
            </div>
          }
        >
          <ul className="pengaturan__peringatan">
            {konfirmasi.map((p) => (
              <li key={p}>
                <Ikon nama="peringatan" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </KerangkaStaf>
  );
}

/** Satu isian: jam (pilih jam), angka (dengan satuan), atau nomor WA. Menampilkan siapa yang terakhir mengubah */
function IsianPengaturan({ aturan, teks, tersimpan, galat, berubah, nonaktif, onUbah }) {
  const id = `pengaturan-${aturan.kunci.replace(".", "-")}`;
  const keterangan = galat ? `${id}-galat` : `${id}-bantuan`;
  const jenisInput = aturan.jenis === "jam" ? "time" : aturan.jenis === "angka" ? "number" : "tel";
  return (
    <div className={"field pengaturan__field" + (berubah ? " pengaturan__field--berubah" : "")}>
      <label className="field__label" htmlFor={id}>
        {aturan.label}
        {berubah && <span className="tag tag--aksen pengaturan__tanda">Diubah</span>}
      </label>
      <div className="pengaturan__baris">
        <input
          id={id}
          type={jenisInput}
          value={teks}
          onChange={(e) => onUbah(e.target.value)}
          disabled={nonaktif}
          inputMode={aturan.jenis === "angka" ? "numeric" : aturan.jenis === "wa" ? "tel" : undefined}
          min={aturan.jenis === "angka" ? aturan.min : undefined}
          max={aturan.jenis === "angka" ? aturan.max : undefined}
          step={aturan.jenis === "jam" ? 60 : 1}
          autoComplete="off"
          aria-invalid={Boolean(galat)}
          aria-describedby={keterangan}
        />
        {aturan.satuan && <span className="pengaturan__satuan">{aturan.satuan}</span>}
      </div>
      {galat ? (
        <p id={`${id}-galat`} className="field__error">
          {galat}
        </p>
      ) : (
        <p id={`${id}-bantuan`} className="field__bantuan">
          {aturan.bantuan ?? (aturan.jenis === "angka" ? `Batas ${aturan.min}–${aturan.max}` : "")}
          {aturan.bantuan && aturan.jenis === "angka" ? ` · Batas ${aturan.min}–${aturan.max}` : ""}
        </p>
      )}
      <p className="pengaturan__riwayat">
        {tersimpan.diubah_oleh
          ? `Terakhir diubah ${tersimpan.diubah_oleh}, ${formatWaktu.format(new Date(tersimpan.updated_at))}`
          : "Nilai awal"}
      </p>
    </div>
  );
}
