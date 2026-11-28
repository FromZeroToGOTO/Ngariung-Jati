import { useEffect } from "react";
import { Navigate, Outlet, useNavigate } from "react-router-dom";
import { EVENT_SESI_BERAKHIR } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { halamanAwal } from "../lib/peran";

// Pembungkus semua halaman staf: wajib login + peran harus sesuai
export default function RuteStaf({ peranDiizinkan }) {
  const { user, status, cekSesi, tandaiSesiBerakhir } = useAuth();
  const navigate = useNavigate();

  // Cek token saat halaman staf pertama kali dibuka / di-refresh
  useEffect(() => {
    if (status === "belum-dicek") cekSesi();
  }, [status, cekSesi]);

  // Token habis (12 jam) → api.js hapus token + pancarkan event → pindah ke /login
  useEffect(() => {
    const saatSesiBerakhir = () => {
      tandaiSesiBerakhir();
      navigate("/login", { replace: true });
    };
    window.addEventListener(EVENT_SESI_BERAKHIR, saatSesiBerakhir);
    return () =>
      window.removeEventListener(EVENT_SESI_BERAKHIR, saatSesiBerakhir);
  }, [navigate, tandaiSesiBerakhir]);

  if (status === "belum-dicek" || status === "memeriksa") {
    return (
      <p className="memeriksa" role="status">
        <span className="spinner" aria-hidden="true" />
        Memeriksa sesi
      </p>
    );
  }

  if (status === "keluar" || !user) {
    return <Navigate to="/login" replace />;
  }

  // Peran tidak sesuai → kembalikan ke halaman miliknya sendiri
  if (peranDiizinkan && !peranDiizinkan.includes(user.peran)) {
    return <Navigate to={halamanAwal(user.peran)} replace />;
  }

  return <Outlet />;
}
