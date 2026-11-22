import knexFactory from 'knex';
import pg from 'pg';
import { env } from '../config/env.js';

// PostgreSQL mengirim BIGINT (semua kolom id, dan hasil count(*)) sebagai teks, misalnya "2".
// Ubah menjadi angka biasa supaya JSON sesuai kontrak API ("id": 2). Aman karena id jauh di bawah 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (nilai) => Number.parseInt(nilai, 10));

export const db = knexFactory({
  client: 'pg',
  connection: env.databaseUrl,
  pool: { min: 0, max: 10 },
});

export const pingDatabase = async () => {
  try {
    await db.raw('select 1');
    return true;
  } catch {
    return false;
  }
};
