// Cifrado simétrico AES-256-GCM para tokens de terceros guardados en la base.
import crypto from 'node:crypto';
import { cfg } from './config.js';

const key = /^[0-9a-f]{64}$/i.test(cfg.tokenKey)
  ? Buffer.from(cfg.tokenKey, 'hex')
  : crypto.createHash('sha256').update('propdesk:' + cfg.sessionSecret).digest(); // solo desarrollo

export function seal(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map(b => b.toString('base64url')).join('.');
}
export function open(sealed) {
  const [iv, tag, enc] = String(sealed).split('.').map(s => Buffer.from(s, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
