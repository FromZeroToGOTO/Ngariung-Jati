import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { initRealtime } from './realtime/socket.js';
import { db } from './db/knex.js';
import { mulaiPengecekBerkala } from './services/pengecek-berkala.js';

const app = createApp();
const server = http.createServer(app);
initRealtime(server);

let hentikanPengecek = () => {};
server.listen(env.port, () => {
  console.log(`Sumping.ai API berjalan di http://localhost:${env.port}/api/v1`);
  hentikanPengecek = mulaiPengecekBerkala();
});

const shutdown = async () => {
  hentikanPengecek();
  server.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
