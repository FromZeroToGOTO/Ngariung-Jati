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

  // GET /auth/me — dipanggil saat aplikasi dibuka / di-refresh
  const cekSesi = useCallback(async () => {
    setStatus("memeriksa");
    try {
      const res = await api.get("/auth/me");
      setUser(res.data.data.user);
      setStatus("masuk");
    } catch {
      setUser(null);
      setStatus("keluar");
    }
  }, []);

  // POST /auth/login. ingat = false: token hilang saat browser ditutup (lihat setToken di lib/api.js)
  const login = useCallback(async (username, password, { ingat = true } = {}) => {
    const res = await api.post("/auth/login", { username, password });
    const { token, user } = res.data.data;
    setToken(token, { ingat }); // setelah ini semua request otomatis membawa token
    setUser(user);
    setStatus("masuk");
    return user;
  }, []);

  const logout = useCallback(() => {
    setToken(null); // hapus token dari localStorage
    setUser(null);
    setStatus("keluar");
  }, []);

  // Dipanggil saat api.js memancarkan EVENT_SESI_BERAKHIR (token sudah dihapus api.js)
  const tandaiSesiBerakhir = useCallback(() => {
    setUser(null);
    setStatus("keluar");
  }, []);

  const value = useMemo(
    () => ({ user, status, cekSesi, login, logout, tandaiSesiBerakhir }),
    [user, status, cekSesi, login, logout, tandaiSesiBerakhir],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth harus dipakai di dalam <AuthProvider>");
  return ctx;
}
