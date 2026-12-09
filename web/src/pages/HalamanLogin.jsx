import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import fotoWarung from "../assets/foto/login-warung.webp";
import fotoWarungKecil from "../assets/foto/login-warung-768.webp";
import Ikon from "../components/Ikon";
import LangkahMfa from "../components/LangkahMfa";
import LogoSumping from "../components/LogoSumping";
import { useAuth } from "../context/AuthContext";
import { api, getErrorMessage } from "../lib/api";
import { halamanAwal } from "../lib/peran";
import "./HalamanLogin.css";

// Halaman login staf, mengikuti desain Sumping.ai (paket aset login: reference/login.html).

/**
 * Halaman staf yang tadi dibuka sebelum diarahkan ke login (RuteStaf mengisi state.dari). Hanya alamat di aplikasi
 * ini; peran yang tidak berhak tetap dialihkan RuteStaf ke halaman miliknya.
 */
const tujuanSetelahLogin = (dari) =>
  typeof dari === "string" && dari.startsWith("/") && !dari.startsWith("//") && !dari.startsWith("/login")
    ? dari
    : null;

// Saat 400, backend mengirim errors: [{ field: 'username', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

export default function HalamanLogin() {
  const { login, terapkanMasuk, user, status, cekSesi } = useAuth();
  const navigate = useNavigate();
  const dari = tujuanSetelahLogin(useLocation().state?.dari);

  const [form, setForm] = useState({ username: "", password: "" });
  const [ingat, setIngat] = useState(true);
  const [errorField, setErrorField] = useState({});
  const [pesanError, setPesanError] = useState("");
  const [sedangMasuk, setSedangMasuk] = useState(false);
  const [lihatSandi, setLihatSandi] = useState(false);
  const [bantuanSandi, setBantuanSandi] = useState(false);
  // Manager/kasir (MFA, 9 Des): jawaban login yang meminta kode -> tampil langkah kedua
  const [mfa, setMfa] = useState(null);
  const [sedangReset, setSedangReset] = useState(false);
  const [pesanReset, setPesanReset] = useState("");

  // Kalau token lama masih berlaku, tidak perlu login ulang
  useEffect(() => {
    if (status === "belum-dicek") cekSesi();
  }, [status, cekSesi]);

  // Begitu status "masuk" (login sukses / token masih valid) → kembali ke halaman tujuan, atau halaman sesuai peran
  useEffect(() => {
    if (status === "masuk" && user) {
      navigate(dari ?? halamanAwal(user.peran), { replace: true });
    }
  }, [status, user, navigate, dari]);

  useEffect(() => {
    const judulLama = document.title;
    document.title = "Masuk staf · Sumping.ai";
    return () => {
      document.title = judulLama;
    };
  }, []);

  function ubah(e) {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrorField((err) => ({ ...err, [name]: undefined }));
  }

  // POST /auth/password/forgot: jawaban selalu sama (tidak membocorkan apakah akunnya ada)
  async function kirimTautanReset() {
    setSedangReset(true);
    setPesanReset("");
    try {
      const res = await api.post("/auth/password/forgot", { username: form.username.trim() });
      setPesanReset(res.data.data.pesan);
    } catch (error) {
      setPesanReset(getErrorMessage(error));
    } finally {
      setSedangReset(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setPesanError("");
    setErrorField({});
    setSedangMasuk(true);
    try {
      const hasil = await login(form.username.trim(), form.password, { ingat });
      if (hasil.mfa) setMfa(hasil.mfa);
      // pindah halaman (sudah masuk) ditangani useEffect di atas
    } catch (error) {
      // 400 → pesan per field; 401 / 403 / 429 → pesan umum (sudah bahasa Indonesia dari backend)
      const perField = ambilErrorPerField(error);
      setErrorField(perField);
      setPesanError(Object.keys(perField).length > 0 ? "" : getErrorMessage(error));
    } finally {
      setSedangMasuk(false);
    }
  }

  return (
    <div className="masuk">
      <section className="masuk__hero" aria-labelledby="masuk-salam">
        <img
          className="masuk__foto"
          src={fotoWarung}
          srcSet={`${fotoWarungKecil} 768w, ${fotoWarung} 1374w`}
          sizes="(min-width: 1040px) 56vw, 100vw"
          width="1374"
          height="1145"
          alt="Bangunan Warung Pengkolan Jati 2 dengan papan nama, dikelilingi pepohonan"
          fetchPriority="high"
        />
        {/* Foto dikaburkan dan digelapkan kecuali di sekitar papan nama */}
        <div className="masuk__kabur" aria-hidden="true" />
        <div className="masuk__bayang" aria-hidden="true" />

        <p className="masuk__logo">
          <LogoSumping varian="terang" ukuran="besar" />
        </p>

        <div className="masuk__salam">
          <p className="masuk__label">Portal staf</p>
          <h1 id="masuk-salam" className="masuk__judul">
            Wilujeng sumping.
          </h1>
          <blockquote className="masuk__kutipan">
            Hadirkan kehangatan rasa &amp; silaturahmi Sunda di setiap hidangan.
          </blockquote>
        </div>

        <p className="masuk__alamat">
          <Ikon nama="lokasi" ukuran={16} />
          Warung Pengkolan Jati 2 · Sawah Pojok, Cimalaka, Sumedang
        </p>
      </section>

      <main className="masuk__sisi">
        {/* Form terbuka tanpa kartu: logo dan garis pemisah, judul besar, kolom setinggi 60px */}
        <div className="masuk__wadah">
          {/* Pelanggan yang tidak sengaja masuk ke sini (tautan "Masuk sebagai staf") bisa kembali ke beranda */}
          <Link className="masuk__kembali" to="/">
            <Ikon nama="kiri" ukuran={18} />
            Kembali ke beranda
          </Link>

          <div className="masuk__merek-form">
            <LogoSumping varian="gelap" ukuran="besar" />
          </div>

          <div className="masuk__kepala">
            <p className="masuk__label-form">Warung Pengkolan Jati 2</p>
            <h2 className="masuk__judul-form">Masuk ke akun staf</h2>
            <p className="masuk__sub">Manager &amp; kasir: masuk dengan email terdaftar. Staf lain: ID staf dari supervisor.</p>
          </div>

          {mfa ? (
            <LangkahMfa
              data={mfa}
              username={form.username}
              onSelesai={(hasil) => terapkanMasuk(hasil, { ingat })}
              onBatal={(pesan) => {
                setMfa(null);
                setForm((f) => ({ ...f, password: "" }));
                setPesanError(pesan);
              }}
            />
          ) : (
            <form className="masuk__form" onSubmit={handleSubmit} noValidate>
              <div className="masuk__isian">
                <div className="masuk__field">
                  <label className="masuk__label-field" htmlFor="username">
                    Email atau ID staf
                  </label>
                  <div className={"masuk__kotak" + (errorField.username ? " masuk__kotak--galat" : "")}>
                    <Ikon nama="pengguna" />
                    <input
                      id="username"
                      name="username"
                      placeholder="nama@gmail.com atau ID staf"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={form.username}
                      onChange={ubah}
                      disabled={sedangMasuk}
                      aria-invalid={Boolean(errorField.username)}
                      aria-describedby={errorField.username ? "username-galat" : undefined}
                    />
                  </div>
                  {errorField.username && (
                    <p id="username-galat" className="masuk__galat">
                      {errorField.username}
                    </p>
                  )}
                </div>

                <div className="masuk__field">
                  <div className="masuk__baris-label">
                    <label className="masuk__label-field" htmlFor="password">
                      Kata sandi
                    </label>
                    <button
                      type="button"
                      className="masuk__lupa"
                      onClick={() => setBantuanSandi((v) => !v)}
                      aria-expanded={bantuanSandi}
                      aria-controls="bantuan-sandi"
                    >
                      Lupa sandi?
                    </button>
                  </div>
                  <div
                    className={"masuk__kotak masuk__kotak--sandi" + (errorField.password ? " masuk__kotak--galat" : "")}
                  >
                    <Ikon nama="gembok" />
                    <input
                      id="password"
                      name="password"
                      type={lihatSandi ? "text" : "password"}
                      placeholder="Masukkan kata sandi"
                      autoComplete="current-password"
                      value={form.password}
                      onChange={ubah}
                      disabled={sedangMasuk}
                      aria-invalid={Boolean(errorField.password)}
                      aria-describedby={errorField.password ? "password-galat" : undefined}
                    />
                    <button
                      type="button"
                      className="masuk__mata"
                      onClick={() => setLihatSandi((v) => !v)}
                      aria-pressed={lihatSandi}
                      aria-label={lihatSandi ? "Sembunyikan sandi" : "Tampilkan sandi"}
                    >
                      <Ikon nama={lihatSandi ? "mata-tutup" : "mata"} />
                    </button>
                  </div>
                  {errorField.password && (
                    <p id="password-galat" className="masuk__galat">
                      {errorField.password}
                    </p>
                  )}
                  {/* 9 Des: manager dan kasir menerima tautan reset di email. Peran lain tetap lewat manager */}
                  <div id="bantuan-sandi" className="masuk__bantuan masuk__bantuan-aksi" hidden={!bantuanSandi}>
                    <span>
                      <strong>Manager dan kasir:</strong> isi nama pengguna di atas, lalu kami kirim tautan atur ulang
                      ke email akunmu. Staf lain: hubungi manager.
                    </span>
                    <button
                      type="button"
                      className="tombol tombol--garis"
                      onClick={() => void kirimTautanReset()}
                      disabled={sedangReset || form.username.trim().length < 3}
                    >
                      {sedangReset && <span className="spinner" aria-hidden="true" />}
                      Kirim tautan atur ulang
                    </button>
                    {pesanReset && <span role="status">{pesanReset}</span>}
                  </div>
                </div>

                <label className="masuk__ingat">
                  <input type="checkbox" checked={ingat} onChange={(e) => setIngat(e.target.checked)} />
                  Ingat saya di perangkat ini
                </label>
              </div>

              {pesanError && (
                <p className="masuk__pesan" role="alert">
                  <Ikon nama="peringatan" />
                  <span>{pesanError}</span>
                </p>
              )}

              <button className="masuk__tombol" type="submit" disabled={sedangMasuk}>
                {sedangMasuk && <span className="spinner" aria-hidden="true" />}
                {sedangMasuk ? "Memproses" : "Masuk"}
              </button>
            </form>
          )}
        </div>

        <footer className="masuk__kaki">
          <p className="masuk__hak">© 2026 Sumping.ai · Warung Pengkolan Jati 2</p>
        </footer>
      </main>
    </div>
  );
}
