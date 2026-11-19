# web/ — Frontend Sumping.ai (React + Vite)

Pemilik utama: Farrel (halaman pelanggan & antrean), Juanda (halaman pesanan, dapur, kasir, manager).

```bash
npm install
npm run dev      # http://localhost:5173 (bisa dibuka dari HP di Wi-Fi yang sama)
npm run lint
npm run build
```

- Panggil backend **selalu** lewat `src/lib/api.js` (Axios bersama). Pesan error untuk pengguna
  ambil dari `getErrorMessage(error)`.
- Saat dev, `/api` dan `/socket.io` diteruskan ke backend `http://localhost:3000` (lihat `vite.config.js`).
- Desain **mobile-first**: staf hanya memakai HP dan laptop, tidak ada tablet.
