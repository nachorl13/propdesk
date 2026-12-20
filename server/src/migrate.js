// Ejecuta en orden los .sql de db/migrations que todavía no se aplicaron.
// Usa un advisory lock para que dos instancias no migren a la vez.
import fs from 'node:fs';
import path from 'node:path';
import { pool } from './db.js';

const dir = new URL('../db/migrations/', import.meta.url).pathname;

export async function migrate({ log = console.log } = {}) {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727274)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map(r => r.name));
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      await c.query('BEGIN');
      try {
        await c.query(sql);
        await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await c.query('COMMIT');
        log(`[migrate] aplicada ${f}`);
      } catch (e) {
        await c.query('ROLLBACK');
        throw new Error(`Falló la migración ${f}: ${e.message}`);
      }
    }
  } finally {
    await c.query('SELECT pg_advisory_unlock(727274)').catch(() => { });
    c.release();
  }
}

// Uso por CLI: npm run migrate
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  migrate().then(() => { console.log('[migrate] base de datos al día'); return pool.end(); }).catch(e => { console.error(e.message); process.exit(1); });
}
