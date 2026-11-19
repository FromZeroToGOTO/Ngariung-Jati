import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // host: true agar bisa dibuka dari HP di jaringan Wi-Fi yang sama (uji mobile-first)
    host: true,
    port: 5173,
    proxy: {
      // Saat dev, /api dan /socket.io diteruskan ke backend, jadi tidak perlu urus CORS
      '/api': 'http://localhost:3000',
      '/socket.io': { target: 'http://localhost:3000', ws: true },
    },
  },
})
