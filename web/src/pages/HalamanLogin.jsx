import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Ikon from "../components/Ikon";
import KerangkaPelanggan from "../components/KerangkaPelanggan";
import { useAuth } from "../context/AuthContext";
import { FOTO_BANGUNAN } from "../data/foto";
import { getErrorMessage } from "../lib/api";
import { halamanAwal } from "../lib/peran";
import "./HalamanLogin.css";

// Saat 400, backend mengirim errors: [{ field: 'username', message: '...' }, ...]
function ambilErrorPerField(error) {
  const errors = error?.response?.data?.errors;
  if (!Array.isArray(errors)) return {};
  return Object.fromEntries(errors.map((e) => [e.field, e.message]));
}

export default function HalamanLogin() {
  const { login, user, status, cekSesi } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({ username: "", password: "" });
  const [errorField, setErrorField] = useState({});
  const [pesanError, setPesanError] = useState("");
  const [sedangMasuk, setSedangMasuk] = useState(false);
  const [lihatSandi, setLihatSandi] = useState(false);

  // Kalau token lama masih berlaku, tidak perlu login ulang
  useEffect(() => {
    if (status === "belum-dicek") cekSesi();
  }, [status, cekSesi]);

  // Begitu status "masuk" (login sukses / token masih valid) → ke halaman sesuai peran
  useEffect(() => {
    if (status === "masuk" && user) {
      navigate(halamanAwal(user.peran), { replace: true });
    }
  }, [status, user, navigate]);

  function ubah(e) {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrorField((err) => ({ ...err, [name]: undefined }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setPesanError("");
    setErrorField({});
    setSedangMasuk(true);
    try {
      await login(form.username.trim(), form.password);
      // pindah halaman ditangani useEffect di atas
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
    <KerangkaPelanggan
      judul="Khusus staf"
      tengah
      foto={FOTO_BANGUNAN}
      samping={
        <p className="login__penjelasan">
          Masuk dengan akun peranmu untuk mengelola antrean, pesanan, dapur, dan tagihan
        </p>
      }
    >
      <div className="kartu login muncul">
        <h2 className="login__judul">Masuk</h2>

        <form className="login__form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="username">
              Nama pengguna
            </label>
            <input
              id="username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={form.username}
              onChange={ubah}
              disabled={sedangMasuk}
              aria-invalid={Boolean(errorField.username)}
              aria-describedby={errorField.username ? "username-galat" : undefined}
            />
            {errorField.username && (
              <p id="username-galat" className="field__error">
                {errorField.username}
              </p>
            )}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="password">
              Kata sandi
            </label>
            <div className="field__kotak">
              <input
                id="password"
                name="password"
                type={lihatSandi ? "text" : "password"}
                autoComplete="current-password"
                value={form.password}
                onChange={ubah}
                disabled={sedangMasuk}
                aria-invalid={Boolean(errorField.password)}
                aria-describedby={errorField.password ? "password-galat" : undefined}
              />
              <button
                type="button"
                className="tombol tombol--hantu tombol--ikon"
                onClick={() => setLihatSandi((v) => !v)}
                aria-pressed={lihatSandi}
                aria-label={lihatSandi ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
              >
                <Ikon nama={lihatSandi ? "mata-tutup" : "mata"} />
              </button>
            </div>
            {errorField.password && (
              <p id="password-galat" className="field__error">
                {errorField.password}
              </p>
            )}
          </div>

          {pesanError && (
            <p className="pesan-error" role="alert">
              <Ikon nama="peringatan" />
              <span>{pesanError}</span>
            </p>
          )}

          <button className="tombol tombol--utama tombol--besar tombol--penuh" type="submit" disabled={sedangMasuk}>
            {sedangMasuk && <span className="spinner" aria-hidden="true" />}
            {sedangMasuk ? "Memproses" : "Masuk"}
          </button>
        </form>
      </div>
    </KerangkaPelanggan>
  );
}
