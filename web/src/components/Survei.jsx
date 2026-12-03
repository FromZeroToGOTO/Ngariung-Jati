import { useId, useState } from "react";
import { getErrorMessage } from "../lib/api";
import Ikon from "./Ikon";
import "./Survei.css";

// Survei kepuasan dan ulasan per menu setelah lunas (kontrak API kelompok I). Anonim: tanpa nama dan nomor HP.

const ARTI_BINTANG = { 1: "Sangat kurang", 2: "Kurang", 3: "Cukup", 4: "Baik", 5: "Sangat baik" };
const ASPEK = [
  ["rating_rasa", "Rasa makanan"],
  ["rating_waktu_tunggu", "Waktu tunggu"],
  ["rating_pelayanan", "Pelayanan"],
];
const MAKS_KOMENTAR = 1000;
const MAKS_ULASAN_MENU = 500;

/**
 * Pilih 1-5 bintang (radiogroup, panah kiri/kanan untuk keyboard).
 * bisaKosong: ketuk bintang yang sama sekali lagi untuk menghapus pilihan (aspek opsional).
 */
function PilihBintang({ nilai, onUbah, label, besar = false, bisaKosong = false }) {
  function tekanTombol(e) {
    const arah = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!arah) return;
    e.preventDefault();
    const baru = Math.min(5, Math.max(1, (nilai ?? 0) + arah));
    onUbah(baru);
    e.currentTarget.querySelectorAll("button")[baru - 1]?.focus();
  }

  return (
    <div className={"bintang" + (besar ? " bintang--besar" : "")} role="radiogroup" aria-label={label} onKeyDown={tekanTombol}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={nilai === n}
          aria-label={`${n} bintang, ${ARTI_BINTANG[n].toLowerCase()}`}
          tabIndex={(nilai ?? 1) === n ? 0 : -1}
          className={"bintang__tombol" + (nilai >= n ? " bintang__tombol--isi" : "")}
          onClick={() => onUbah(bisaKosong && nilai === n ? null : n)}
        >
          <Ikon nama="bintang" ukuran={besar ? 36 : 24} />
        </button>
      ))}
    </div>
  );
}

/** Formulir survei. onKirim(body) mengirim ke backend; error-nya tampil di sini */
export function FormSurvei({ onKirim }) {
  const [rating, setRating] = useState(null);
  const [aspek, setAspek] = useState({ rating_rasa: null, rating_waktu_tunggu: null, rating_pelayanan: null });
  const [komentar, setKomentar] = useState("");
  const [sedang, setSedang] = useState(false);
  const [galat, setGalat] = useState("");
  const idKomentar = useId();
  const idJudul = useId();

  async function kirim(e) {
    e.preventDefault();
    if (!rating) return;
    setSedang(true);
    setGalat("");
    try {
      await onKirim({ rating, ...aspek, komentar: komentar.trim() || null });
    } catch (error) {
      setGalat(getErrorMessage(error));
      setSedang(false);
    }
  }

  return (
    <form className="kartu survei" onSubmit={kirim} aria-labelledby={idJudul} noValidate>
      <div>
        <h2 id={idJudul} className="survei__judul">
          Bagaimana kunjunganmu?
        </h2>
        <p className="teks-redup">Penilaianmu membantu kami memperbaiki rasa dan pelayanan.</p>
      </div>

      <div className="survei__utama">
        <PilihBintang nilai={rating} onUbah={setRating} label="Penilaian keseluruhan" besar />
        <p className="survei__arti" aria-live="polite">
          {rating ? ARTI_BINTANG[rating] : "Ketuk bintang untuk menilai"}
        </p>
      </div>

      <fieldset className="survei__aspek">
        <legend className="field__label">Lebih rinci (boleh dilewati)</legend>
        {ASPEK.map(([kunci, label]) => (
          <div key={kunci} className="survei__baris-aspek">
            <span>{label}</span>
            <PilihBintang nilai={aspek[kunci]} onUbah={(n) => setAspek((lama) => ({ ...lama, [kunci]: n }))} label={label} bisaKosong />
          </div>
        ))}
      </fieldset>

      <div className="field">
        <label className="field__label" htmlFor={idKomentar}>
          Komentar (boleh dilewati)
        </label>
        <textarea
          id={idKomentar}
          className="survei__komentar"
          value={komentar}
          onChange={(e) => setKomentar(e.target.value)}
          maxLength={MAKS_KOMENTAR}
          rows={3}
          placeholder="Misalnya: bakakaknya enak, tapi sambalnya kurang pedas"
        />
        <p className="field__bantuan survei__hitung angka">
          {komentar.length}/{MAKS_KOMENTAR}
        </p>
      </div>

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      <button type="submit" className="tombol tombol--utama tombol--besar tombol--penuh" disabled={!rating || sedang}>
        {sedang && <span className="spinner" aria-hidden="true" />}
        Kirim penilaian
      </button>
      <p className="survei__anonim teks-redup">
        <Ikon nama="gembok" ukuran={14} />
        Anonim: nama dan nomor HP tidak disimpan.
      </p>
    </form>
  );
}

/**
 * Ulasan per menu yang dipesan (POST /public/sessions/:token/menu-reviews). menu = sesi.menu_bisa_diulas.
 * Setiap menu: bintang (wajib kalau mau dikirim) + teks opsional yang dibuka lewat "Tulis ulasan". Yang dikirim hanya
 * menu yang diberi bintang; menu yang dilewati masih bisa diulas nanti (selama 24 jam setelah lunas).
 * onKirim(ulasan) mengirim ke backend; error-nya tampil di sini.
 */
export function FormUlasanMenu({ menu, onKirim }) {
  const [isian, setIsian] = useState({}); // menu_item_id -> { rating, ulasan, buka }
  const [sedang, setSedang] = useState(false);
  const [galat, setGalat] = useState("");
  const idJudul = useId();

  const ubahMenu = (id, ubahan) => setIsian((lama) => ({ ...lama, [id]: { ...lama[id], ...ubahan } }));
  const dinilai = menu.filter((m) => isian[m.menu_item_id]?.rating);

  async function kirim(e) {
    e.preventDefault();
    const tanpaBintang = menu.find((m) => !isian[m.menu_item_id]?.rating && isian[m.menu_item_id]?.ulasan?.trim());
    if (tanpaBintang) {
      setGalat(`Beri bintang dulu untuk ${tanpaBintang.nama}`);
      return;
    }
    if (dinilai.length === 0) return;
    setSedang(true);
    setGalat("");
    try {
      await onKirim(
        dinilai.map((m) => ({
          menu_item_id: m.menu_item_id,
          rating: isian[m.menu_item_id].rating,
          ulasan: isian[m.menu_item_id].ulasan?.trim() || null,
        })),
      );
      setIsian({});
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setSedang(false);
    }
  }

  return (
    <form className="kartu survei ulasan-menu" onSubmit={kirim} aria-labelledby={idJudul} noValidate>
      <div>
        <h2 id={idJudul} className="survei__judul">
          Gimana menunya?
        </h2>
        <p className="teks-redup">Beri bintang untuk menu yang kamu pesan. Ulasanmu tampil di menu untuk tamu lain.</p>
      </div>

      <ul className="ulasan-menu__daftar">
        {menu.map((m) => {
          const isi = isian[m.menu_item_id] ?? {};
          const idTeks = `ulasan-${m.menu_item_id}`;
          return (
            <li key={m.menu_item_id} className="ulasan-menu__baris">
              <div className="ulasan-menu__kepala">
                <span className="ulasan-menu__nama">{m.nama}</span>
                <PilihBintang
                  nilai={isi.rating ?? null}
                  onUbah={(n) => ubahMenu(m.menu_item_id, { rating: n })}
                  label={`Bintang untuk ${m.nama}`}
                  bisaKosong
                />
              </div>
              {isi.buka ? (
                <div className="field">
                  <label className="tak-terlihat" htmlFor={idTeks}>
                    Ulasan {m.nama}
                  </label>
                  <textarea
                    id={idTeks}
                    className="survei__komentar"
                    value={isi.ulasan ?? ""}
                    onChange={(e) => ubahMenu(m.menu_item_id, { ulasan: e.target.value })}
                    maxLength={MAKS_ULASAN_MENU}
                    rows={2}
                    placeholder={`Misalnya: ${m.nama.toLowerCase()} empuk, bumbunya meresap`}
                  />
                  <p className="field__bantuan survei__hitung angka">
                    {(isi.ulasan ?? "").length}/{MAKS_ULASAN_MENU}
                  </p>
                </div>
              ) : (
                <button type="button" className="tautan ulasan-menu__tulis" onClick={() => ubahMenu(m.menu_item_id, { buka: true })}>
                  <Ikon nama="pensil" ukuran={14} />
                  Tulis ulasan (boleh dilewati)
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {galat && (
        <p className="pesan-error" role="alert">
          <Ikon nama="peringatan" />
          <span>{galat}</span>
        </p>
      )}

      <button type="submit" className="tombol tombol--utama tombol--besar tombol--penuh" disabled={dinilai.length === 0 || sedang}>
        {sedang && <span className="spinner" aria-hidden="true" />}
        {dinilai.length > 1 ? `Kirim ulasan ${dinilai.length} menu` : "Kirim ulasan"}
      </button>
    </form>
  );
}

/** Setelah ulasan menu terkirim */
export function TerimaKasihUlasanMenu() {
  return (
    <div className="kartu info-kunjungan survei-terima-kasih">
      <Ikon nama="centang" />
      <div>
        <p className="info-kunjungan__judul">Ulasan menu terkirim</p>
        <p className="teks-redup">Hatur nuhun, ulasanmu membantu tamu lain memilih menu.</p>
      </div>
    </div>
  );
}

/** Setelah survei terkirim (juga saat halaman dibuka lagi) */
export function TerimaKasihSurvei() {
  return (
    <div className="kartu info-kunjungan survei-terima-kasih">
      <Ikon nama="bintang" />
      <div>
        <p className="info-kunjungan__judul">Terima kasih atas penilaianmu!</p>
        <p className="teks-redup">Sampai jumpa lagi di Warung Pengkolan Jati.</p>
      </div>
    </div>
  );
}
