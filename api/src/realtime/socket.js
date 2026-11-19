import { Server } from 'socket.io';
import { env } from '../config/env.js';

let io;

/**
 * Inisialisasi Socket.IO di atas HTTP server yang sama dengan Express.
 * Room yang dipakai (rencana):
 *   - "kitchen"         : Kitchen Display (pesanan baru & perubahan status)
 *   - "waiters"         : notifikasi siap saji
 *   - "reception"       : perubahan antrean & meja
 *   - "queue:<token>"   : halaman status pelanggan
 *   - "table:<token>"   : halaman meja/tagihan pelanggan
 * Autentikasi room staf ditambahkan bersama modul auth.
 */
export const initRealtime = (httpServer) => {
  io = new Server(httpServer, {
    cors: { origin: env.corsOrigin, credentials: true },
  });

  io.on('connection', (socket) => {
    socket.on('join', (room) => {
      if (typeof room === 'string' && room.length <= 100) socket.join(room);
    });
  });

  return io;
};

/** Kirim event ke satu room. Aman dipanggil walau realtime belum di-init (misal saat test). */
export const emitTo = (room, event, payload) => {
  if (io) io.to(room).emit(event, payload);
};
