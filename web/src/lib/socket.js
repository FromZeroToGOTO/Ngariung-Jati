import { io } from "socket.io-client";

/**
 * Sambungan real-time (Socket.IO), lihat docs/kontrak-api.md bagian "Real-time".
 * - Dev: alamat yang sama dengan halaman; /socket.io diteruskan Vite ke backend.
 * - Production: origin dari VITE_API_URL (contoh https://api.sumping.example/api/v1 -> https://api.sumping.example).
 */
const VITE_API_URL = import.meta.env.VITE_API_URL;
const alamatServer = VITE_API_URL ? new URL(VITE_API_URL, window.location.href).origin : undefined;

/** Sambungan pelanggan (tanpa login). Panggil .connect() sendiri, lalu emit 'join' dengan token. */
export const buatSoketPelanggan = () =>
  io(alamatServer, { autoConnect: false, transports: ["websocket", "polling"] });

/** Pesan backend saat tiket login staf tidak sah / kedaluwarsa (kontrak "Sambungan ditolak") */
export const PESAN_SESI_BERAKHIR = "Sesi login berakhir, silakan login kembali";

/**
 * Sambungan staf: membawa tiket login, backend otomatis memasukkan ke room sesuai peran.
 * Tiket dibaca dari localStorage yang sama dengan api.js (kunci 'sumping_token', lihat kontrak).
 */
export const buatSoketStaf = () => {
  let token = null;
  try {
    token = localStorage.getItem("sumping_token");
  } catch {
    /* localStorage tidak tersedia */
  }
  return io(alamatServer, { autoConnect: false, transports: ["websocket", "polling"], auth: { token } });
};
