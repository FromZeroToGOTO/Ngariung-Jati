import KerangkaStaf from "../components/KerangkaStaf";
import { useAuth } from "../context/AuthContext";
import { DESKRIPSI_PERAN } from "../lib/peran";

// Halaman sementara untuk tiap peran, sampai halaman aslinya selesai dibuat
export default function HalamanSementara({ judul }) {
  const { user } = useAuth();

  return (
    <KerangkaStaf judul={judul}>
      <div className="kartu">
        <p style={{ fontWeight: 700 }}>Halaman ini sedang dibuat</p>
        <p className="teks-redup" style={{ marginTop: 4 }}>
          Nanti berisi: {DESKRIPSI_PERAN[user?.peran] ?? judul}.
        </p>
      </div>
    </KerangkaStaf>
  );
}
