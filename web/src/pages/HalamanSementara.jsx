import KerangkaStaf from "../components/KerangkaStaf";
import { useAuth } from "../context/AuthContext";
import { DESKRIPSI_PERAN } from "../lib/peran";

// Halaman sementara untuk tiap peran, sampai halaman aslinya selesai dibuat
export default function HalamanSementara({ judul }) {
  const { user } = useAuth();

  return (
    <KerangkaStaf judul={judul}>
      <div className="kartu sementara">
        <p className="sementara__judul">Halaman ini sedang dibuat</p>
        <p className="teks-redup">Nanti berisi: {DESKRIPSI_PERAN[user?.peran] ?? judul}</p>
      </div>
    </KerangkaStaf>
  );
}
