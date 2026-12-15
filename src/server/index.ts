import path from 'node:path';
import { openDatabase } from './db/client.js';
import { createApp } from './app.js';

const isProd = process.env.NODE_ENV === 'production';
const url = process.env.DATABASE_URL?.trim() || undefined;

if (isProd && !url) {
  console.error('DATABASE_URL is required in production. Task data must live in PostgreSQL, not on the local disk.');
  process.exit(1);
}

const database = await openDatabase(url ? { url } : { dataDir: process.env.PGLITE_DIR || path.resolve('.data/pglite') });
const { app, hub } = createApp(database, { staticDir: path.resolve('dist/client') });
const port = Number(process.env.PORT) || 3000;

const server = app.listen(port, () => {
  console.log(`TaskFlow listening on http://localhost:${port} (database: ${database.kind})`);
  if (database.kind === 'pglite') console.log('Using embedded PGlite in ./.data — for local development only.');
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  hub.close();
  server.close();
  await database.close().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
