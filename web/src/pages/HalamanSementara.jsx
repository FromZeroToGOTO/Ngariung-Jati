import { useAuth } from "../context/AuthContext";
import { NAMA_PERAN } from "../lib/peran";

// Halaman sementara untuk tiap peran, sampai halaman aslinya selesai dibuat
export default function HalamanSementara({ judul }) {
  const { user, logout } = useAuth();

  return (
    <main style={{ padding: 24, textAlign: "left" }}>
      <h1>{judul}</h1>
      <p>
        Masuk sebagai <strong>{user?.nama}</strong> (
        {NAMA_PERAN[user?.peran] ?? user?.peran})
      </p>
      <p>Halaman ini masih sementara. Nanti diganti dengan halaman aslinya.</p>
      <button type="button" onClick={logout}>
        Keluar
      </button>
    </main>
  );
}
