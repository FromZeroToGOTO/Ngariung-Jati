// Dipakai oleh CLI knex (npm run migrate / seed). .env dimuat lewat flag --env-file di package.json.
const connection = process.env.DATABASE_URL ?? 'postgres://sumping:sumping@localhost:5434/sumping';

export default {
  client: 'pg',
  connection,
  pool: { min: 0, max: 10 },
  migrations: {
    directory: './src/db/migrations',
    tableName: 'knex_migrations',
  },
  seeds: {
    directory: './src/db/seeds',
  },
};
