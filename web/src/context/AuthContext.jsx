import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { api, setToken } from "../lib/api";

const AuthContext = createContext(null);

// Token perangkat kasir yang diingat 12 jam (MFA, 9 Des), per username, di localStorage perangkat ini
const kunciPerangkat = (username) => `sumping_perangkat_${username.trim().toLowerCase()}`;
const bacaPerangkat = (username) => {
  try {
    return localStorage.getItem(kunciPerangkat(username));
  } catch {
    return null;
  }
};
const simpanPerangkat = (username, token) => {
  try {
    localStorage.setItem(kunciPerangkat(username), token);
  } catch {
    /* storage tidak tersedia (mode privat): kasir memasukkan kode setiap login */
  }
};

// status: 'belum-dicek' | 'memeriksa' | 'masuk' | 'keluar'
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState("belum-dicek");
  // true setelah tombol Keluar: RuteStaf tidak membawa alamat asal ke /login, supaya staf berikutnya di perangkat
  // ini mulai dari halaman awal perannya. Sesi berakhir / belum login = false (alamat asal dibawa)
  const [keluarSengaja, setKeluarSengaja] = useState(false);

  /**
   * GET /auth/me — dipanggil saat aplikasi dibuka / di-refresh. Mengembalikan true bila sesi sah.
   * `diLatar`: pemeriksaan ulang saat halaman staf sedang dipakai (mis. soket diputus server). Status tidak diubah ke
   * "memeriksa", karena RuteStaf akan mengganti halaman dengan layar tunggu dan isian formulir hilang. Di latar,
   * hanya 401 yang mengakhiri sesi (api.js sudah membawa ke /login); jaringan putus tidak mengeluarkan staf.
   */
  const cekSesi = useCallback(async ({ diLatar = false } = {}) => {
    if (!diLatar) setStatus("memeriksa");
    try {
      const res = await api.get("/auth/me");
      setUser(res.data.data.user);
      setStatus("masuk");
      return true;
    } catch (error) {
      if (diLatar && error?.response?.status !== 401) return false;
      setUser(null);
      setStatus("keluar");
      setKeluarSengaja(false);
      return false;
    }
  }, []);

  /** Simpan tiket akses lalu tandai masuk. ingat = false: token hilang saat browser ditutup (setToken di lib/api.js) */
  const terapkanMasuk = useCallback((data, { ingat = true } = {}) => {
    setToken(data.token, { ingat }); // setelah ini semua request otomatis membawa token
    setUser(data.user);
    setStatus("masuk");
    setKeluarSengaja(false);
    return data.user;
  }, []);

  /**
   * POST /auth/login. Peran tanpa MFA langsung masuk -> { masuk: true }.
   * Manager/kasir (MFA, 9 Des) -> { mfa: { mfa, tiket_mfa, pendaftaran?, user } }: halaman login meminta kode dulu.
   * Kasir mengirim token perangkat yang diingat 12 jam, jadi login ulang di laptop yang sama tidak perlu kode.
   */
  const login = useCallback(
    async (username, password, { ingat = true } = {}) => {
      const perangkat_token = bacaPerangkat(username) ?? undefined;
      const res = await api.post("/auth/login", { username, password, perangkat_token });
      const data = res.data.data;
      if (!data.token) return { mfa: data };
      terapkanMasuk(data, { ingat });
      return { masuk: true };
    },
    [terapkanMasuk],
  );

  /**
   * POST /auth/mfa/verify. Tidak langsung masuk: saat pendaftaran pertama, halaman login menampilkan kode cadangan
   * dulu, lalu memanggil terapkanMasuk. Token perangkat kasir disimpan di sini.
   */
  const verifikasiMfa = useCallback(async (tiketMfa, kode, username) => {
    const res = await api.post("/auth/mfa/verify", { tiket_mfa: tiketMfa, kode });
    const data = res.data.data;
    if (data.perangkat_token) simpanPerangkat(username, data.perangkat_token);
    return data;
  }, []);

  const logout = useCallback(() => {
    setToken(null); // hapus token dari localStorage
    setUser(null);
    setStatus("keluar");
    setKeluarSengaja(true);
  }, []);

  // Dipanggil saat api.js memancarkan EVENT_SESI_BERAKHIR (token sudah dihapus api.js)
  const tandaiSesiBerakhir = useCallback(() => {
    setUser(null);
    setStatus("keluar");
    setKeluarSengaja(false);
  }, []);

  const value = useMemo(
    () => ({ user, status, keluarSengaja, cekSesi, login, verifikasiMfa, terapkanMasuk, logout, tandaiSesiBerakhir }),
    [user, status, keluarSengaja, cekSesi, login, verifikasiMfa, terapkanMasuk, logout, tandaiSesiBerakhir],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth harus dipakai di dalam <AuthProvider>");
  return ctx;
}
