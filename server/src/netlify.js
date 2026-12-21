// Despliegue con Netlify adelante: Netlify sirve el frontend y reenvía (proxy) /api, /auth, /uploads y /webhooks
// a este servidor. Cada pedido reenviado trae el header X-PropDesk-Proxy con NETLIFY_PROXY_SECRET (también se acepta
// x-nf-sign, el JWS HS256 de las redirecciones "signed" de Netlify).
// Si el secreto está configurado, se rechaza todo pedido que no venga firmado por Netlify: así nadie puede saltear
// el proxy entrando directo a la URL del servidor, y la IP del cliente que informa Netlify es confiable.
import crypto from 'node:crypto';
import { cfg } from './config.js';

const b64url = buf => Buffer.from(buf).toString('base64url');

export function verifyNetlifySignature(token, secret, now = Date.now() / 1000) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  const [h, p, sig] = parts;
  let header, payload;
  try { header = JSON.parse(Buffer.from(h, 'base64url')); payload = JSON.parse(Buffer.from(p, 'base64url')); } catch { return false; }
  if (header.alg !== 'HS256') return false;
  const expected = b64url(crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest());
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return payload.iss === 'netlify' && typeof payload.exp === 'number' && payload.exp > now - 30;
}

// Para pruebas: arma un token igual al que envía Netlify.
export function signLikeNetlify(secret, exp = Math.floor(Date.now() / 1000) + 60) {
  const h = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64url(JSON.stringify({ deploy_context: 'production', exp, iss: 'netlify', site_url: 'https://test.netlify.app' }));
  return `${h}.${p}.${b64url(crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest())}`;
}

// Header X-PropDesk-Proxy que agrega Netlify en cada redirección (el valor se inserta al compilar).
export function verifyProxyHeader(value, secret) {
  if (!value || !secret) return false;
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(value), h(secret));
}

// Huella corta del secreto para comparar el log de Render con el log de compilación de Netlify.
export const secretFingerprint = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 8);

export function netlifyGuard(req, res, next) {
  if (!cfg.netlifyProxySecret || req.path === '/healthz') return next();
  const ok = verifyProxyHeader(req.get('x-propdesk-proxy'), cfg.netlifyProxySecret)
    || verifyNetlifySignature(req.get('x-nf-sign'), cfg.netlifyProxySecret);
  if (!ok) {
    return res.status(403).json({ error: 'Acceso directo no permitido: entrá por la dirección de Netlify.' });
  }
  // IP real del visitante según Netlify (para los límites de intentos de inicio de sesión).
  const ip = req.get('x-nf-client-connection-ip') || String(req.get('x-forwarded-for') || '').split(',')[0].trim();
  if (ip) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  next();
}
