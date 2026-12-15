import path from 'node:path';
import fs from 'node:fs';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Database {
  db: DB;
  kind: 'postgres' | 'pglite';
  ping(): Promise<void>;
  close(): Promise<void>;
}

const MIGRATIONS = path.resolve(process.cwd(), 'drizzle');

/**
 * Opens the database and applies pending migrations.
 * - DATABASE_URL set  -> real PostgreSQL (production / shared).
 * - otherwise         -> embedded PGlite (local dev & tests only). `dataDir` undefined = in-memory.
 */
export async function openDatabase(opts: { url?: string; dataDir?: string } = {}): Promise<Database> {
  if (opts.url) {
    const { Pool } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const needsSsl = !/localhost|127\.0\.0\.1/.test(opts.url) && !/sslmode=disable/.test(opts.url);
    const pool = new Pool({
      connectionString: opts.url,
      max: 5,
      idleTimeoutMillis: 30_000,
      // Managed providers (Neon, Supabase, Render) require TLS.
      // Set DATABASE_SSL_NO_VERIFY=true only for providers using self-signed certificates.
      ssl: needsSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_NO_VERIFY !== 'true' } : undefined,
    });
    pool.on('error', (err) => console.error('[db] idle client error', err.message));
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS });
    return {
      db: db as unknown as DB,
      kind: 'postgres',
      ping: async () => void (await pool.query('select 1')),
      close: () => pool.end(),
    };
  }

  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  if (opts.dataDir) fs.mkdirSync(opts.dataDir, { recursive: true });
  const client = new PGlite(opts.dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return {
    db: db as unknown as DB,
    kind: 'pglite',
    ping: async () => void (await client.query('select 1')),
    close: () => client.close(),
  };
}
