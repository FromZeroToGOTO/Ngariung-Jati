import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getErrorMessage } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useJudulHalaman } from "../lib/judulHalaman";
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
  useJudulHalaman("Masuk");

  const [form, setForm] = useState({ username: "", password: "" });
  const [errorField, setErrorField] = useState({});
  const [pesanError, setPesanError] = useState("");
  const [sedangMasuk, setSedangMasuk] = useState(false);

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
      setPesanError(
        Object.keys(perField).length > 0 ? "" : getErrorMessage(error),
      );
    } finally {
      setSedangMasuk(false);
    }
  }

  return (
    <main className="login">
      <section className="login__kepala">
        <p className="login__label">Khusus staf, Warung Pengkolan Jati Cabang 2</p>
        <h1 className="login__judul merek">Sumping.ai</h1>
        <p className="login__tagline">Antrean, meja, dan pesanan Warung Pengkolan Jati dalam satu layar.</p>
      </section>

      <div className="login__kartu kartu">
        <h2 className="login__sapaan">Masuk</h2>
        <p className="teks-redup">Gunakan akun staf yang diberikan manager.</p>

        <form className="login__form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="username">Nama pengguna</label>
            <input
              id="username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              value={form.username}
              onChange={ubah}
              disabled={sedangMasuk}
              aria-invalid={Boolean(errorField.username)}
            />
            {errorField.username && (
              <p className="field__error">{errorField.username}</p>
            )}
          </div>

          <div className="field">
            <label htmlFor="password">Kata sandi</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={form.password}
              onChange={ubah}
              disabled={sedangMasuk}
              aria-invalid={Boolean(errorField.password)}
            />
            {errorField.password && (
              <p className="field__error">{errorField.password}</p>
            )}
          </div>

          {pesanError && (
            <p className="pesan-error" role="alert">
              {pesanError}
            </p>
          )}

          <button
            className="tombol tombol--utama tombol--penuh"
            type="submit"
            disabled={sedangMasuk}
          >
            {sedangMasuk ? "Memproses..." : "Masuk"}
          </button>
        </form>
      </div>
    </main>
  );
}
