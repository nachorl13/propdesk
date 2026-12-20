// Almacenamiento de fotos. STORAGE=disk: archivos en UPLOAD_DIR (VPS con Docker).
// STORAGE=db: dentro de PostgreSQL, tabla photo_blobs (Render y otras plataformas con disco efímero).
// Para escalar, reemplazar por S3/R2 con la misma interfaz.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg } from './config.js';
import { q } from './db.js';

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const KEY_RE = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;
const MAX = 8 * 1024 * 1024;

const bad = msg => Object.assign(new Error(msg), { status: 400 });

// Decodifica un data URL y verifica el tipo real por "magic bytes" (no confía en el MIME declarado).
export function decodeImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw bad('Formato de imagen no soportado (usar JPEG, PNG o WebP).');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX) throw bad('Cada foto debe pesar menos de 8 MB.');
  const sig = buf.subarray(0, 12);
  const real = sig[0] === 0xff && sig[1] === 0xd8 && sig[2] === 0xff ? 'image/jpeg'
    : sig.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
      : sig.toString('latin1', 0, 4) === 'RIFF' && sig.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null;
  if (!real) throw bad('El archivo no es una imagen válida.');
  return { buf, mime: real };
}

const inDb = () => cfg.storage === 'db';
export async function put(buf, mime) {
  const key = `${crypto.randomUUID()}.${EXT[mime]}`;
  if (inDb()) { await q('INSERT INTO photo_blobs (key, mime, data) VALUES ($1, $2, $3)', [key, mime, buf]); return key; }
  await fs.mkdir(cfg.uploadDir, { recursive: true });
  await fs.writeFile(path.join(cfg.uploadDir, key), buf, { flag: 'wx' });
  return key;
}
const checkKey = key => { if (!KEY_RE.test(key)) throw bad('Clave de archivo inválida.'); return key; };
const safe = key => path.join(cfg.uploadDir, checkKey(key));
export async function read(key) {
  if (!inDb()) return fs.readFile(safe(key));
  const r = await q('SELECT data FROM photo_blobs WHERE key = $1', [checkKey(key)]);
  if (!r.rows[0]) throw Object.assign(new Error('La foto no existe.'), { status: 404 });
  return r.rows[0].data;
}
export async function remove(keys) {
  const ok = keys.filter(k => KEY_RE.test(k));
  if (inDb()) { if (ok.length) await q('DELETE FROM photo_blobs WHERE key = ANY($1)', [ok]); return; }
  await Promise.all(ok.map(k => fs.unlink(path.join(cfg.uploadDir, k)).catch(() => { })));
}
export const isKey = key => KEY_RE.test(String(key || ''));
export const urlFor = key => `/uploads/${key}`;
export const keyFromUrl = url => { const k = String(url || '').replace(/^.*\/uploads\//, ''); return KEY_RE.test(k) ? k : null; };
export const mimeFor = key => Object.entries(EXT).find(([, e]) => key.endsWith('.' + e))[0];
