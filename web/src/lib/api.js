import axios from 'axios'

/**
 * Klien Axios bersama untuk semua halaman.
 * - Dev: baseURL relatif (/api/v1) diteruskan Vite proxy ke backend.
 * - Production: isi VITE_API_URL di web/.env (contoh: https://api.sumping.example/api/v1).
 */
export const api = axios.create({
  // || (bukan ??) supaya VITE_API_URL yang ditulis kosong tetap memakai /api/v1
  baseURL: import.meta.env.VITE_API_URL || '/api/v1',
  timeout: 15000,
})

/** Nama event saat sesi login berakhir (401). Halaman/router bisa mendengarkannya untuk pindah ke login. */
export const EVENT_SESI_BERAKHIR = 'sumping:sesi-berakhir'

const TOKEN_KEY = 'sumping_token'

/**
 * Token login staf (kunci 'sumping_token', lihat kontrak).
 * "Ingat saya" dicentang (bawaan) -> localStorage, tetap ada setelah browser ditutup.
 * Tidak dicentang -> sessionStorage, hilang saat browser ditutup (cocok untuk perangkat bersama).
 */
export const getToken = () => {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY)
  } catch {
    return null /* storage tidak tersedia (mode privat) */
  }
}

export const setToken = (token, { ingat = true } = {}) => {
  try {
    localStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(TOKEN_KEY)
    if (token) (ingat ? localStorage : sessionStorage).setItem(TOKEN_KEY, token)
  } catch {
    /* storage tidak tersedia (mode privat) */
  }
}

api.interceptors.request.use((config) => {
  const token = getToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

/**
 * Sesuai kontrak API: kalau backend menjawab 401 (token salah/kedaluwarsa), hapus token lalu kirim
 * event EVENT_SESI_BERAKHIR agar aplikasi mengarahkan ke halaman login.
 * Login gagal (POST /auth/login) dikecualikan karena 401 di sana berarti password salah.
 */
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const adalahLogin = error?.config?.url?.includes('/auth/login')
    if (error?.response?.status === 401 && !adalahLogin) {
      setToken(null)
      window.dispatchEvent(new Event(EVENT_SESI_BERAKHIR))
    }
    return Promise.reject(error)
  },
)

/**
 * Ubah error Axios menjadi pesan yang jelas untuk ditampilkan ke pengguna.
 * Backend selalu mengirim { status, message, errors? }.
 */
export const getErrorMessage = (error) => {
  if (error?.response?.data?.message) return error.response.data.message
  if (error?.code === 'ECONNABORTED') return 'Server terlalu lama merespons, coba lagi.'
  if (error?.request) return 'Tidak dapat terhubung ke server. Periksa koneksi internet.'
  return 'Terjadi kesalahan, coba lagi.'
}
