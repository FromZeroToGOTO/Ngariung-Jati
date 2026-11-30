import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { api, setToken } from "../lib/api";

const AuthContext = createContext(null);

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

  // POST /auth/login. ingat = false: token hilang saat browser ditutup (lihat setToken di lib/api.js)
  const login = useCallback(async (username, password, { ingat = true } = {}) => {
    const res = await api.post("/auth/login", { username, password });
    const { token, user } = res.data.data;
    setToken(token, { ingat }); // setelah ini semua request otomatis membawa token
    setUser(user);
    setStatus("masuk");
    setKeluarSengaja(false);
    return user;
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
    () => ({ user, status, keluarSengaja, cekSesi, login, logout, tandaiSesiBerakhir }),
    [user, status, keluarSengaja, cekSesi, login, logout, tandaiSesiBerakhir],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth harus dipakai di dalam <AuthProvider>");
  return ctx;
}
