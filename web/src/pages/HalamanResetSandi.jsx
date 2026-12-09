import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Ikon from "../components/Ikon";
import LogoSumping from "../components/LogoSumping";
import { api, getErrorMessage } from "../lib/api";
import "./HalamanLogin.css";

// Atur ulang password manager/kasir dari tautan email (/reset-password?token=..., 9 Des 2026):
// POST /auth/password/reset { token, password }. Tautan berlaku 30 menit dan sekali pakai; semua sesi lama berakhir.

const MIN_SANDI = 8;

export default function HalamanResetSandi() {
  const [cari] = useSearchParams();
  const token = cari.get("token") ?? "";
  const [sandi, setSandi] = useState("");
  const [ulang, setUlang] = useState("");
  const [lihat, setLihat] = useState(false);
  const [galat, setGalat] = useState("");
  const [sedang, setSedang] = useState(false);
  const [selesai, setSelesai] = useState(null); // username setelah berhasil

  useEffect(() => {
    const judulLama = document.title;
    document.title = "Atur ulang sandi · Sumping.ai";
    return () => {
      document.title = judulLama;
    };
  }, []);

  const galatIsian =
    sandi.length > 0 && sandi.length < MIN_SANDI
      ? `Minimal ${MIN_SANDI} karakter`
      : ulang.length > 0 && ulang !== sandi
        ? "Kedua sandi belum sama"
        : "";

  async function kirim(e) {
    e.preventDefault();
    setGalat("");
    setSedang(true);
    try {
      const res = await api.post("/auth/password/reset", { token, password: sandi });
      setSelesai(res.data.data.username);
    } catch (error) {
      setGalat(getErrorMessage(error));
    } finally {
      setSedang(false);
    }
  }

  return (
    <div className="masuk">
      <main className="masuk__sisi masuk__sisi--tunggal">
        <div className="masuk__wadah">
          <Link className="masuk__kembali" to="/login">
            <Ikon nama="kiri" ukuran={18} />
            Kembali ke login
          </Link>
          <div className="masuk__merek-form">
            <LogoSumping varian="gelap" ukuran="besar" />
          </div>

          {selesai ? (
            <div className="masuk__form">
              <div className="masuk__kepala">
                <p className="masuk__label-form">Sandi sudah diganti</p>
                <h2 className="masuk__judul-form">Silakan masuk lagi</h2>
                <p className="masuk__sub">
                  Sandi akun <strong>{selesai}</strong> sudah diganti. Semua perangkat yang masih login dengan sandi lama
                  sudah dikeluarkan.
                </p>
              </div>
              <Link className="masuk__tombol" to="/login">
                Ke halaman login
              </Link>
            </div>
          ) : !token ? (
            <div className="masuk__form">
              <div className="masuk__kepala">
                <h2 className="masuk__judul-form">Tautan tidak lengkap</h2>
                <p className="masuk__sub">Buka tautan dari email persis seperti yang dikirim, atau minta tautan baru.</p>
              </div>
              <Link className="masuk__tombol" to="/login">
                Minta tautan baru
              </Link>
            </div>
          ) : (
            <form className="masuk__form" onSubmit={kirim} noValidate>
              <div className="masuk__kepala">
                <p className="masuk__label-form">Manager dan kasir</p>
                <h2 className="masuk__judul-form">Buat sandi baru</h2>
                <p className="masuk__sub">Minimal {MIN_SANDI} karakter. Jangan pakai sandi yang sama dengan akun lain.</p>
              </div>
              <div className="masuk__isian">
                {[
                  ["sandi-baru", "Sandi baru", sandi, setSandi, "new-password"],
                  ["sandi-ulang", "Ulangi sandi baru", ulang, setUlang, "new-password"],
                ].map(([id, label, nilai, ubah, auto]) => (
                  <div key={id} className="masuk__field">
                    <label className="masuk__label-field" htmlFor={id}>
                      {label}
                    </label>
                    <div className="masuk__kotak masuk__kotak--sandi">
                      <Ikon nama="gembok" />
                      <input
                        id={id}
                        type={lihat ? "text" : "password"}
                        autoComplete={auto}
                        value={nilai}
                        onChange={(e) => ubah(e.target.value)}
                        disabled={sedang}
                      />
                      {id === "sandi-baru" && (
                        <button
                          type="button"
                          className="masuk__mata"
                          onClick={() => setLihat((v) => !v)}
                          aria-pressed={lihat}
                          aria-label={lihat ? "Sembunyikan sandi" : "Tampilkan sandi"}
                        >
                          <Ikon nama={lihat ? "mata-tutup" : "mata"} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {galatIsian && <p className="masuk__galat">{galatIsian}</p>}
              </div>
              {galat && (
                <p className="masuk__pesan" role="alert">
                  <Ikon nama="peringatan" />
                  <span>{galat}</span>
                </p>
              )}
              <button
                className="masuk__tombol"
                type="submit"
                disabled={sedang || sandi.length < MIN_SANDI || sandi !== ulang}
              >
                {sedang && <span className="spinner" aria-hidden="true" />}
                {sedang ? "Menyimpan" : "Simpan sandi baru"}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
