import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api, getErrorMessage } from "../lib/api";
import Ikon from "./Ikon";

const JEDA_KIRIM_ULANG = 60; // detik

/**
 * Langkah kedua login manager dan kasir (MFA lewat email, 9 Des 2026). Tampil setelah password benar.
 *   - perlu_email: login pertama, staf mengisi emailnya -> POST /auth/mfa/send -> masukkan kode
 *   - perlu_kode: kode 6 digit sudah dikirim ke email tersimpan
 * Memakai kelas halaman login (HalamanLogin.css) supaya tampilannya sama.
 */
export default function LangkahMfa({ data, username, onSelesai, onBatal }) {
  const { verifikasiMfa } = useAuth();
  const [langkah, setLangkah] = useState(data.mfa === "perlu_email" ? "email" : "kode");
  const [emailTujuan, setEmailTujuan] = useState(data.email ?? "");
  const [email, setEmail] = useState("");
  const [kode, setKode] = useState("");
  const [galat, setGalat] = useState("");
  const [info, setInfo] = useState("");
  const [sedang, setSedang] = useState(false);
  const [jeda, setJeda] = useState(data.mfa === "perlu_kode" ? JEDA_KIRIM_ULANG : 0);
  const isian = useRef(null);
  const kasir = data.user.peran === "kasir";

  useEffect(() => {
    isian.current?.focus();
  }, [langkah]);

  useEffect(() => {
    if (jeda <= 0) return undefined;
    const t = setTimeout(() => setJeda((j) => j - 1), 1000);
    return () => clearTimeout(t);
  }, [jeda]);

  /** Tiket 10 menit habis: kembali ke password */
  function tanganiGalat(error) {
    const pesan = getErrorMessage(error);
    if (error?.response?.status === 401 && /login lagi/i.test(pesan)) onBatal(pesan);
    else setGalat(pesan);
  }

  async function kirimKode(e, { ulang = false } = {}) {
    e?.preventDefault();
    setGalat("");
    setInfo("");
    setSedang(true);
    try {
      const res = await api.post("/auth/mfa/send", {
        tiket_mfa: data.tiket_mfa,
        ...(langkah === "email" && { email: email.trim() }),
      });
      setEmailTujuan(res.data.data.email);
      setLangkah("kode");
      setKode("");
      setJeda(JEDA_KIRIM_ULANG);
      if (ulang) setInfo("Kode baru sudah dikirim. Kode sebelumnya tidak berlaku lagi.");
    } catch (error) {
      tanganiGalat(error);
    } finally {
      setSedang(false);
    }
  }

  async function verifikasi(e) {
    e.preventDefault();
    setGalat("");
    setInfo("");
    setSedang(true);
    try {
      onSelesai(await verifikasiMfa(data.tiket_mfa, kode.trim(), username));
    } catch (error) {
      setKode("");
      tanganiGalat(error);
    } finally {
      setSedang(false);
    }
  }

  const pesanGalat = galat && (
    <p className="masuk__pesan" role="alert">
      <Ikon nama="peringatan" />
      <span>{galat}</span>
    </p>
  );
  const tombolGantiAkun = (
    <button type="button" className="masuk__lupa" onClick={() => onBatal("")}>
      Ganti akun
    </button>
  );

  if (langkah === "email") {
    return (
      <form className="masuk__form masuk-mfa" onSubmit={kirimKode} noValidate>
        <div className="masuk__kepala">
          <p className="masuk__label-form">Verifikasi dua langkah · {data.user.nama}</p>
          <h2 className="masuk__judul-form">Daftarkan email</h2>
          <p className="masuk__sub">
            Akun manager dan kasir wajib verifikasi lewat email. Kode masuk dan tautan lupa sandi akan dikirim ke email
            ini, jadi pakai email yang kamu buka setiap hari.
          </p>
        </div>
        <div className="masuk__field">
          <label className="masuk__label-field" htmlFor="email-mfa">
            Email
          </label>
          <div className={"masuk__kotak" + (galat ? " masuk__kotak--galat" : "")}>
            <Ikon nama="pengguna" />
            <input
              ref={isian}
              id="email-mfa"
              type="email"
              placeholder="nama@gmail.com"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={sedang}
              aria-invalid={Boolean(galat)}
            />
          </div>
        </div>
        {pesanGalat}
        <button className="masuk__tombol" type="submit" disabled={sedang || !/^\S+@\S+\.\S+$/.test(email.trim())}>
          {sedang && <span className="spinner" aria-hidden="true" />}
          {sedang ? "Mengirim" : "Kirim kode"}
        </button>
        <div className="masuk-mfa__bawah">{tombolGantiAkun}</div>
      </form>
    );
  }

  return (
    <form className="masuk__form masuk-mfa" onSubmit={verifikasi} noValidate>
      <div className="masuk__kepala">
        <p className="masuk__label-form">Verifikasi dua langkah · {data.user.nama}</p>
        <h2 className="masuk__judul-form">Cek email kamu</h2>
        <p className="masuk__sub">
          Kode 6 digit sudah dikirim ke <strong>{emailTujuan}</strong>. Berlaku 5 menit; periksa juga folder spam.{" "}
          {kasir ? "Perangkat ini akan diingat selama 12 jam (satu shift)." : "Akun manager diminta kode lagi setiap 1 jam."}
        </p>
      </div>

      <div className="masuk__field">
        <label className="masuk__label-field" htmlFor="kode-mfa">
          Kode 6 digit
        </label>
        <div className={"masuk__kotak" + (galat ? " masuk__kotak--galat" : "")}>
          <Ikon nama="gembok" />
          <input
            ref={isian}
            id="kode-mfa"
            className="masuk-mfa__kode angka"
            placeholder="123456"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={kode}
            onChange={(e) => setKode(e.target.value.replace(/\D/g, ""))}
            disabled={sedang}
            aria-invalid={Boolean(galat)}
          />
        </div>
      </div>

      {pesanGalat}
      {info && (
        <p className="masuk-mfa__info" role="status">
          <Ikon nama="centang" ukuran={16} />
          {info}
        </p>
      )}

      <button className="masuk__tombol" type="submit" disabled={sedang || kode.length !== 6}>
        {sedang && <span className="spinner" aria-hidden="true" />}
        {sedang ? "Memeriksa" : "Verifikasi"}
      </button>

      <div className="masuk-mfa__bawah">
        <button type="button" className="masuk__lupa" disabled={sedang || jeda > 0} onClick={() => void kirimKode(null, { ulang: true })}>
          {jeda > 0 ? `Kirim ulang kode (${jeda} dtk)` : "Kirim ulang kode"}
        </button>
        {tombolGantiAkun}
      </div>
    </form>
  );
}
