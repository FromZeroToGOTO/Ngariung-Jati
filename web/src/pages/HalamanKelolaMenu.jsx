import { useCallback, useMemo, useState } from "react";
import { AngkaKartu } from "../components/DasborStaf";
import Dialog from "../components/Dialog";
import Ikon from "../components/Ikon";
import { AlatMenu, DaftarMenu, ItemMenu, useSaringMenu } from "../components/KatalogMenu";
import KerangkaStaf from "../components/KerangkaStaf";
import { useToast } from "../context/ToastContext";
import { formatRupiah } from "../lib/antrean";
import { api, getErrorMessage } from "../lib/api";
import { useMuatOtomatis, useSoketStaf } from "../lib/useSoketStaf";
import "./HalamanKelolaMenu.css";

// Kelola menu (manager): GET /menu?aktif=semua (termasuk yang tidak dijual), ubah lewat PATCH /menu/:id dan
// PATCH /menu-variants/:id (hanya kolom yang berubah). Perubahan dikabarkan backend lewat menu:diubah, jadi menu
// pelanggan dan layar staf lain ikut diperbarui. Tidak ada tambah/hapus menu (kontrak E): menu yang berhenti
// dijual cukup dimatikan.

const KATEGORI = [
  ["makanan", "Makanan"],
  ["sambel", "Sambel"],
  ["cemilan", "Cemilan"],
  ["aneka_gorengan", "Aneka Gorengan"],
  ["minuman", "Minuman"],
];
const KELAS_MASAK = [
  ["cepat", "Cepat"],
  ["normal", "Normal"],
  ["lama", "Lama"],
];
const LABEL_KELAS = { cepat: "Masak cepat", normal: "Masak normal", lama: "Masak lama" };
const MAKS_HARGA = 1_000_000;
/** 409 dari backend yang sebenarnya milik satu kolom: tampilkan juga di bawah kolom itu */
const PESAN_KE_KOLOM = { "Nama menu sudah dipakai": "nama", "Nama varian sudah dipakai di menu ini": "nama" };

const teksAtauNull = (teks) => (teks.trim() === "" ? null : teks.trim());
/** "Ayam, pedas bakar" -> ["ayam", "pedas", "bakar"] (huruf kecil, tanpa dobel) */
const bacaTag = (teks) => [...new Set(teks.split(/[,\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))];

const isianDari = (menu) => ({
  nama: menu.nama,
  kategori: menu.kategori,
  kelas_masak: menu.kelas_masak,
  satuan: menu.satuan ?? "",
  deskripsi: menu.deskripsi ?? "",
  tag: menu.tag.join(", "),
  foto_url: menu.foto_url ?? "",
  andalan: menu.andalan,
  aktif: menu.aktif,
  varian: menu.varian.map((v) => ({ id: v.id, nama: v.nama, harga: String(v.harga), aktif: v.aktif })),
});

/** Kolom menu yang berbeda dari data tersimpan (body PATCH /menu/:id) */
function ubahanMenu(asli, isian) {
  const ubahan = {};
  if (isian.nama.trim() !== asli.nama) ubahan.nama = isian.nama.trim();
  if (isian.kategori !== asli.kategori) ubahan.kategori = isian.kategori;
  if (isian.kelas_masak !== asli.kelas_masak) ubahan.kelas_masak = isian.kelas_masak;
  for (const kolom of ["satuan", "deskripsi", "foto_url"]) {
    if (teksAtauNull(isian[kolom]) !== (asli[kolom] ?? null)) ubahan[kolom] = teksAtauNull(isian[kolom]);
  }
  const tag = bacaTag(isian.tag);
  if (tag.join(",") !== asli.tag.join(",")) ubahan.tag = tag;
  if (isian.andalan !== asli.andalan) ubahan.andalan = isian.andalan;
  if (isian.aktif !== asli.aktif) ubahan.aktif = isian.aktif;
  return ubahan;
}

/** Urutan kirim: yang dinyalakan dulu, yang dimatikan terakhir (aturan "minimal satu ukuran dijual") */
const urutanKirim = ({ ubahan }) => (ubahan.aktif === true ? 0 : ubahan.aktif === false ? 2 : 1);

/** Ukuran yang berbeda dari data tersimpan: [{ id, ubahan }] (body PATCH /menu-variants/:id) */
function ubahanUkuran(asli, isian) {
  return isian.varian
    .map((v) => {
      const lama = asli.varian.find((x) => x.id === v.id);
      const ubahan = {};
      if (v.nama.trim() !== lama.nama) ubahan.nama = v.nama.trim();
      if (Number(v.harga) !== lama.harga) ubahan.harga = Number(v.harga);
      if (v.aktif !== lama.aktif) ubahan.aktif = v.aktif;
      return { id: v.id, ubahan };
    })
    .filter((u) => Object.keys(u.ubahan).length > 0)
    .sort((a, b) => urutanKirim(a) - urutanKirim(b));
}

/** Pemeriksaan cepat di browser (aturan sama dengan kontrak E); pemeriksaan utama tetap di backend */
function periksa(isian) {
  const galat = {};
  const nama = isian.nama.trim();
  if (nama.length === 0) galat.nama = "Nama menu wajib diisi";
  if (nama.length > 100) galat.nama = "Nama menu maksimal 100 huruf";
  const foto = isian.foto_url.trim();
  if (foto && !/^https:\/\/\S+$/i.test(foto)) galat.foto_url = "Link foto harus diawali https://";
  const tag = bacaTag(isian.tag);
  if (tag.some((t) => !/^[a-z0-9_]{1,30}$/.test(t))) galat.tag = "Tag hanya huruf kecil, angka, dan _ (maks 30 huruf)";
  else if (tag.length > 10) galat.tag = "Maksimal 10 tag";
  for (const v of isian.varian) {
    if (!v.nama.trim()) galat[`varian-${v.id}-nama`] = "Nama ukuran wajib diisi";
    const harga = Number(v.harga);
    if (!/^\d+$/.test(v.harga) || harga < 1 || harga > MAKS_HARGA) {
      galat[`varian-${v.id}-harga`] = `Harga ${formatRupiah(1)}–${formatRupiah(MAKS_HARGA)}`;
    }
  }
  if (!isian.varian.some((v) => v.aktif)) galat.varian = "Minimal satu ukuran tetap dijual";
  return galat;
}

export default function HalamanKelolaMenu() {
  const { tampilkan } = useToast();
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState("");
  const [diubah, setDiubah] = useState(null); // menu yang sedang diubah
  const saring = useSaringMenu(data);

  const muat = useCallback(async () => {
    try {
      const { data: res } = await api.get("/menu", { params: { aktif: "semua" } });
      setData(res.data);
      setGalat("");
    } catch (error) {
      setGalat(getErrorMessage(error));
    }
  }, []);

  const muatSebentarLagi = useMuatOtomatis(muat, 60_000);
  const tersambung = useSoketStaf(
    { "menu:diubah": muatSebentarLagi, "menu:ketersediaan": muatSebentarLagi },
    () => void muat(),
  );

  const ringkasan = useMemo(() => {
    const semua = data?.kategori.flatMap((k) => k.items) ?? [];
    const dijual = semua.filter((m) => m.aktif);
    return {
      dijual: dijual.length,
      tidakDijual: semua.length - dijual.length,
      habis: dijual.filter((m) => !m.bisa_dipesan).length,
    };
  }, [data]);

  return (
    <KerangkaStaf
      judul="Kelola menu"
      keterangan={
        <>
          <span>Perubahan langsung terlihat di menu pelanggan</span>
          <span className={"sambungan" + (tersambung ? " sambungan--aktif" : "")}>
            {tersambung ? "Tersambung" : "Menyambungkan"}
          </span>
        </>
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

      <section className="ringkasan" aria-label="Ringkasan menu">
        <AngkaKartu label="Dijual" nilai={data ? ringkasan.dijual : null} sub="menu" />
        <AngkaKartu label="Tidak dijual" nilai={data ? ringkasan.tidakDijual : null} sub="disembunyikan dari pelanggan" />
        <AngkaKartu label="Habis sekarang" nilai={data ? ringkasan.habis : null} sub="ditandai dapur/waiters" perhatian={ringkasan.habis > 0} />
      </section>

      <AlatMenu data={data} saring={saring} modus="staf" lengket={false} />

      <DaftarMenu
        tampil={saring.tampil}
        saring={saring}
        renderItem={(menu) => (
          <ItemMenu
            key={menu.id}
            menu={menu}
            labelHabis={false}
            aksi={
              <button
                type="button"
                className="tombol tombol--garis kelola-menu__ubah"
                onClick={() => setDiubah(menu)}
                aria-label={`Ubah ${menu.nama}`}
              >
                <Ikon nama="pensil" ukuran={16} />
                Ubah
              </button>
            }
            varian={<RincianMenu menu={menu} />}
          />
        )}
      />

      {diubah && (
        <DialogUbahMenu
          menu={diubah}
          onTutup={() => setDiubah(null)}
          onTersimpan={(baru) => {
            tampilkan(`${baru.nama} disimpan`);
            setDiubah(null);
            void muat();
          }}
        />
      )}
    </KerangkaStaf>
  );
}

/** Di bawah baris menu: ukuran + harga (dan yang tidak dijual), kelas masak, satuan, tag */
function RincianMenu({ menu }) {
  const banyakUkuran = menu.varian.length > 1 || menu.varian.some((v) => !v.aktif);
  return (
    <div className="kelola-menu__rincian">
      {banyakUkuran && (
        <ul className="kelola-menu__ukuran">
          {menu.varian.map((v) => (
            <li key={v.id} className={v.aktif ? undefined : "kelola-menu__ukuran--mati"}>
              <span>{v.nama}</span>
              <span className="angka">{formatRupiah(v.harga)}</span>
              {!v.aktif && <span className="tag tag--redup">Tidak dijual</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="kelola-menu__meta">
        <span>{LABEL_KELAS[menu.kelas_masak] ?? menu.kelas_masak}</span>
        {menu.satuan && <span>{menu.satuan}</span>}
        {menu.tag.length > 0 && <span>#{menu.tag.join(" #")}</span>}
        {menu.foto_url && <span>Ada foto</span>}
      </p>
    </div>
  );
}

/** Ubah data menu dan ukurannya. Hanya kolom yang berubah yang dikirim */
function DialogUbahMenu({ menu, onTutup, onTersimpan }) {
  const [asli, setAsli] = useState(menu); // data tersimpan terakhir (berubah kalau sebagian sudah tersimpan)
  const [isian, setIsian] = useState(() => isianDari(menu));
  const [galat, setGalat] = useState({});
  const [pesan, setPesan] = useState("");
  const [sedang, setSedang] = useState(false);
  const [fotoGagal, setFotoGagal] = useState(null); // link foto yang gagal dimuat

  const awalan = `ubah-menu-${menu.id}`;
  const ubahanMenuIni = ubahanMenu(asli, isian);
  const ubahanUkuranIni = ubahanUkuran(asli, isian);
  const jumlahUbahan = Object.keys(ubahanMenuIni).length + ubahanUkuranIni.length;
  const foto = isian.foto_url.trim();
  const fotoBisaDilihat = /^https:\/\/\S+$/i.test(foto);

  function ubah(kolom, nilai) {
    setIsian((lama) => ({ ...lama, [kolom]: nilai }));
    if (galat[kolom]) setGalat((g) => ({ ...g, [kolom]: undefined }));
  }

  function ubahUkuran(id, kolom, nilai) {
    setIsian((lama) => ({ ...lama, varian: lama.varian.map((v) => (v.id === id ? { ...v, [kolom]: nilai } : v)) }));
    const kunci = `varian-${id}-${kolom}`;
    if (galat[kunci] || galat.varian) setGalat((g) => ({ ...g, [kunci]: undefined, varian: undefined }));
  }

  async function simpan() {
    const galatBaru = periksa(isian);
    setGalat(galatBaru);
    setPesan("");
    if (Object.keys(galatBaru).length > 0) {
      setPesan("Periksa lagi isian yang ditandai merah");
      return;
    }

    setSedang(true);
    let terbaru = asli;
    let langkah = "menu";
    try {
      const bodyMenu = ubahanMenu(terbaru, isian);
      if (Object.keys(bodyMenu).length > 0) terbaru = (await api.patch(`/menu/${menu.id}`, bodyMenu)).data.data;
      for (const { id, ubahan } of ubahanUkuran(terbaru, isian)) {
        langkah = `varian-${id}`;
        terbaru = (await api.patch(`/menu-variants/${id}`, ubahan)).data.data;
      }
      onTersimpan(terbaru);
    } catch (error) {
      // Yang sudah tersimpan jadi patokan baru, jadi "Simpan" berikutnya hanya mengirim sisanya
      setAsli(terbaru);
      const kunci = (kolom) => (langkah === "menu" ? kolom : `${langkah}-${kolom}`);
      const errors = error.response?.data?.errors;
      const galatServer = Array.isArray(errors)
        ? Object.fromEntries(errors.map((e) => [kunci(e.field.replace(/\[\d+\]$/, "")), e.message]))
        : {};
      const pesanServer = getErrorMessage(error);
      const kolomBentrok = PESAN_KE_KOLOM[pesanServer];
      if (kolomBentrok) galatServer[kunci(kolomBentrok)] = pesanServer;
      setGalat(galatServer);
      setPesan(pesanServer);
      setSedang(false);
    }
  }

  const isianTeks = (kolom, label, opsi = {}) => (
    <div className="field">
      <label className="field__label" htmlFor={`${awalan}-${kolom}`}>
        {label}
        {opsi.opsional && <span className="ubah-menu__opsional"> (opsional)</span>}
      </label>
      <input
        id={`${awalan}-${kolom}`}
        value={isian[kolom]}
        onChange={(e) => ubah(kolom, e.target.value)}
        maxLength={opsi.maks}
        placeholder={opsi.contoh}
        autoComplete="off"
        disabled={sedang}
        aria-invalid={Boolean(galat[kolom])}
        aria-describedby={galat[kolom] ? `${awalan}-${kolom}-galat` : opsi.bantuan ? `${awalan}-${kolom}-bantuan` : undefined}
      />
      {galat[kolom] ? (
        <p id={`${awalan}-${kolom}-galat`} className="field__error">
          {galat[kolom]}
        </p>
      ) : (
        opsi.bantuan && (
          <p id={`${awalan}-${kolom}-bantuan`} className="field__bantuan">
            {opsi.bantuan}
          </p>
        )
      )}
    </div>
  );

  return (
    <Dialog
      judul="Ubah menu"
      keterangan={menu.nama}
      onTutup={sedang ? () => {} : onTutup}
      lebar="640px"
      kaki={
        <>
          {pesan && (
            <p className="pesan-error" role="alert">
              <Ikon nama="peringatan" />
              <span>{pesan}</span>
            </p>
          )}
          <div className="dialog__tombol">
            <button type="button" className="tombol tombol--garis" onClick={onTutup} disabled={sedang}>
              Batal
            </button>
            <button type="button" className="tombol tombol--utama" onClick={() => void simpan()} disabled={sedang || jumlahUbahan === 0}>
              {sedang && <span className="spinner" aria-hidden="true" />}
              {sedang ? "Menyimpan" : "Simpan"}
            </button>
          </div>
        </>
      }
    >
      <div className="ubah-menu">
        <section className="ubah-menu__bagian" aria-labelledby={`${awalan}-judul-data`}>
          <h3 id={`${awalan}-judul-data`} className="ubah-menu__judul">
            Data menu
          </h3>

          {isianTeks("nama", "Nama menu", { maks: 100 })}

          <div className="ubah-menu__dua">
            <div className="field">
              <label className="field__label" htmlFor={`${awalan}-kategori`}>
                Kategori
              </label>
              <select
                id={`${awalan}-kategori`}
                value={isian.kategori}
                onChange={(e) => ubah("kategori", e.target.value)}
                disabled={sedang}
              >
                {KATEGORI.map(([nilai, label]) => (
                  <option key={nilai} value={nilai}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field__label" htmlFor={`${awalan}-kelas`}>
                Lama masak
              </label>
              <select
                id={`${awalan}-kelas`}
                value={isian.kelas_masak}
                onChange={(e) => ubah("kelas_masak", e.target.value)}
                disabled={sedang}
                aria-describedby={`${awalan}-kelas-bantuan`}
              >
                {KELAS_MASAK.map(([nilai, label]) => (
                  <option key={nilai} value={nilai}>
                    {label}
                  </option>
                ))}
              </select>
              <p id={`${awalan}-kelas-bantuan`} className="field__bantuan">
                Gorengan, sambel, minuman: cepat. Bakaran: lama
              </p>
            </div>
          </div>

          <div className="field">
            <label className="field__label" htmlFor={`${awalan}-deskripsi`}>
              Deskripsi <span className="ubah-menu__opsional">(opsional)</span>
            </label>
            <textarea
              id={`${awalan}-deskripsi`}
              value={isian.deskripsi}
              onChange={(e) => ubah("deskripsi", e.target.value)}
              maxLength={500}
              rows={3}
              disabled={sedang}
              placeholder="Mis. ayam kampung utuh dibakar dengan bumbu khas Sunda"
              aria-invalid={Boolean(galat.deskripsi)}
              aria-describedby={`${awalan}-deskripsi-bantuan`}
            />
            <p id={`${awalan}-deskripsi-bantuan`} className={galat.deskripsi ? "field__error" : "field__bantuan angka"}>
              {galat.deskripsi ?? `${isian.deskripsi.length}/500 · tampil di menu pelanggan dan dipakai asisten AI`}
            </p>
          </div>

          <div className="ubah-menu__dua">
            {isianTeks("satuan", "Satuan", { maks: 50, opsional: true, contoh: "Mis. per 10 tusuk" })}
            {isianTeks("tag", "Tag", {
              maks: 400,
              opsional: true,
              contoh: "ayam, bakar",
              bantuan: "Pisahkan dengan koma. Dipakai saringan menu dan saran AI",
            })}
          </div>

          <div className="ubah-menu__foto">
            {isianTeks("foto_url", "Link foto", { maks: 500, opsional: true, contoh: "https://…" })}
            {fotoBisaDilihat &&
              (fotoGagal === foto ? (
                <p className="ubah-menu__foto-gagal">Foto tidak bisa dimuat</p>
              ) : (
                <img
                  key={foto}
                  className="ubah-menu__foto-pratinjau"
                  src={foto}
                  alt={`Pratinjau foto ${isian.nama || menu.nama}`}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  onError={() => setFotoGagal(foto)}
                />
              ))}
          </div>

          <div className="ubah-menu__pilihan">
            <label className="ubah-menu__centang">
              <input type="checkbox" checked={isian.andalan} onChange={(e) => ubah("andalan", e.target.checked)} disabled={sedang} />
              <span>
                <strong>Menu andalan</strong>
                <small>Tampil paling atas dengan tanda Andalan</small>
              </span>
            </label>
            <label className={"ubah-menu__centang" + (isian.aktif ? "" : " ubah-menu__centang--mati")}>
              <input type="checkbox" checked={isian.aktif} onChange={(e) => ubah("aktif", e.target.checked)} disabled={sedang} />
              <span>
                <strong>Dijual</strong>
                <small>{isian.aktif ? "Tampil di menu pelanggan" : "Disembunyikan dari pelanggan dan tidak bisa dipesan"}</small>
              </span>
            </label>
          </div>
        </section>

        <section className="ubah-menu__bagian" aria-labelledby={`${awalan}-judul-ukuran`}>
          <h3 id={`${awalan}-judul-ukuran`} className="ubah-menu__judul">
            Ukuran dan harga
          </h3>
          <ul className="ubah-ukuran">
            {isian.varian.map((v) => {
              const kunci = `varian-${v.id}`;
              return (
                <li key={v.id} className={"ubah-ukuran__baris" + (v.aktif ? "" : " ubah-ukuran__baris--mati")}>
                  <div className="field">
                    <label className="field__label" htmlFor={`${awalan}-${kunci}-nama`}>
                      Ukuran
                    </label>
                    <input
                      id={`${awalan}-${kunci}-nama`}
                      value={v.nama}
                      onChange={(e) => ubahUkuran(v.id, "nama", e.target.value)}
                      maxLength={50}
                      autoComplete="off"
                      disabled={sedang}
                      aria-invalid={Boolean(galat[`${kunci}-nama`])}
                      aria-describedby={galat[`${kunci}-nama`] ? `${awalan}-${kunci}-nama-galat` : undefined}
                    />
                    {galat[`${kunci}-nama`] && (
                      <p id={`${awalan}-${kunci}-nama-galat`} className="field__error">
                        {galat[`${kunci}-nama`]}
                      </p>
                    )}
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor={`${awalan}-${kunci}-harga`}>
                      Harga (Rp)
                    </label>
                    <input
                      id={`${awalan}-${kunci}-harga`}
                      value={v.harga}
                      onChange={(e) => ubahUkuran(v.id, "harga", e.target.value.replace(/\D/g, ""))}
                      inputMode="numeric"
                      maxLength={7}
                      autoComplete="off"
                      disabled={sedang}
                      aria-invalid={Boolean(galat[`${kunci}-harga`])}
                      aria-describedby={`${awalan}-${kunci}-harga-bantuan`}
                    />
                    <p
                      id={`${awalan}-${kunci}-harga-bantuan`}
                      className={galat[`${kunci}-harga`] ? "field__error" : "field__bantuan angka"}
                    >
                      {galat[`${kunci}-harga`] ?? formatRupiah(Number(v.harga) || 0)}
                    </p>
                  </div>
                  <label className="ubah-ukuran__dijual">
                    <input type="checkbox" checked={v.aktif} onChange={(e) => ubahUkuran(v.id, "aktif", e.target.checked)} disabled={sedang} />
                    Dijual
                  </label>
                </li>
              );
            })}
          </ul>
          {galat.varian && <p className="field__error">{galat.varian}</p>}
          <p className="field__bantuan">
            Harga baru berlaku untuk pesanan berikutnya; pesanan dan tagihan yang sudah ada tetap memakai harga lama.
          </p>
        </section>
      </div>
    </Dialog>
  );
}
