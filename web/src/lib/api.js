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

export const setToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* localStorage tidak tersedia (mode privat) */
  }
}

api.interceptors.request.use((config) => {
  try {
    const token = localStorage.getItem(TOKEN_KEY)
    if (token) config.headers.Authorization = `Bearer ${token}`
  } catch {
    /* abaikan */
  }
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
