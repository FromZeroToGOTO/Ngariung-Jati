import knexFactory from 'knex';
import { env } from '../config/env.js';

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
