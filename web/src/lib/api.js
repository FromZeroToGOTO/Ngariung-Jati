import axios from 'axios'

/**
 * Klien Axios bersama untuk semua halaman.
 * - Dev: baseURL relatif (/api/v1) diteruskan Vite proxy ke backend.
 * - Production: isi VITE_API_URL di web/.env (contoh: https://api.sumping.example/api/v1).
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api/v1',
  timeout: 15000,
})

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
 * Ubah error Axios menjadi pesan yang jelas untuk ditampilkan ke pengguna.
 * Backend selalu mengirim { status, message, errors? }.
 */
export const getErrorMessage = (error) => {
  if (error?.response?.data?.message) return error.response.data.message
  if (error?.code === 'ECONNABORTED') return 'Server terlalu lama merespons, coba lagi.'
  if (error?.request) return 'Tidak dapat terhubung ke server. Periksa koneksi internet.'
  return 'Terjadi kesalahan, coba lagi.'
}
