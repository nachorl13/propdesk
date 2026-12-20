// Pool de conexiones a PostgreSQL y helper de transacciones.
import pg from 'pg';
import { cfg } from './config.js';

pg.types.setTypeParser(1700, v => (v == null ? null : parseFloat(v))); // numeric -> number
pg.types.setTypeParser(20, v => (v == null ? null : parseInt(v, 10)));  // bigint -> number (ids < 2^53)
pg.types.setTypeParser(1082, v => v);                                   // date -> 'YYYY-MM-DD'

export const pool = new pg.Pool({
  connectionString: cfg.databaseUrl,
  max: +(process.env.DB_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  ssl: cfg.dbSsl ? { rejectUnauthorized: false } : undefined,
});
pool.on('error', e => console.error('[db] error en cliente inactivo', e.message));

export const q = (text, params) => pool.query(text, params);
export const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;

export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => { });
    throw e;
  } finally {
    c.release();
  }
}
