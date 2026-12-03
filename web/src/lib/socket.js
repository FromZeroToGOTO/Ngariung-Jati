import { io } from "socket.io-client";
import { getToken } from "./api";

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
 * Tiket dibaca lewat getToken() di api.js (kunci 'sumping_token', lihat kontrak), dari localStorage
 * atau sessionStorage sesuai pilihan "Ingat saya" saat login. Dibaca ulang SETIAP kali menyambung (auth berupa
 * fungsi), jadi sambungan ulang memakai tiket terbaru, mis. setelah login lagi di tab lain.
 */
export const buatSoketStaf = () =>
  io(alamatServer, {
    autoConnect: false,
    transports: ["websocket", "polling"],
    auth: (kirim) => kirim({ token: getToken() }),
  });
