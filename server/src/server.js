// PropDesk: punto de entrada. Sirve el frontend y la API REST.
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import pgSession from 'connect-pg-simple';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { cfg, enabled, validateConfig } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { auth, wrap } from './auth.js';
import { accounts } from './accounts.js';
import { properties } from './properties.js';
import { conversations } from './conversations.js';
import { whatsapp, waWebhook } from './whatsapp.js';
import { publicApi } from './public.js';
import { netlifyGuard, secretFingerprint } from './netlify.js';
import { read, isKey, mimeFor } from './storage.js';

validateConfig();
if (cfg.migrateOnStart) await migrate();

const app = express();
app.disable('x-powered-by');
if (cfg.production) app.set('trust proxy', cfg.trustProxy); // detrás de un proxy/balanceador con HTTPS

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com', 'https://*.fbcdn.net', 'https://platform-lookaside.fbsbx.com'],
      connectSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: cfg.production ? [] : null,
    },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' }, // las fotos se usan desde el sitio público
  strictTransportSecurity: cfg.production, // HSTS solo con HTTPS real
}));

app.use(netlifyGuard);
// Las respuestas de la API y del login nunca se guardan en cachés intermedias (CDN de Netlify incluida).
app.use(['/api', '/auth'], (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

app.get('/healthz', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
});

// El webhook necesita el cuerpo crudo para validar la firma: va antes del parser JSON.
app.use(rateLimit({ windowMs: 60e3, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use(waWebhook);
app.use(express.json({ limit: '40mb' })); // las fotos nuevas viajan como data URL
app.use(publicApi);

// Fotos: van antes de la sesión para que nunca lleven cookies (se cachean en el navegador y en la CDN).
if (cfg.storage === 'db') {
  app.get('/uploads/:key', wrap(async (req, res) => {
    if (!isKey(req.params.key)) return res.status(404).end();
    let buf; try { buf = await read(req.params.key); } catch (e) { if (e.status === 404) return res.status(404).end(); throw e; }
    res.set({ 'Content-Type': mimeFor(req.params.key), 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(buf);
  }));
} else app.use('/uploads', express.static(cfg.uploadDir, { maxAge: '365d', immutable: true, fallthrough: false }));

const PgStore = pgSession(session);
app.use(session({
  name: 'propdesk.sid', secret: cfg.sessionSecret, resave: false, saveUninitialized: false, rolling: true,
  store: new PgStore({ pool, tableName: 'user_sessions', pruneSessionInterval: 3600 }),
  cookie: { httpOnly: true, sameSite: 'lax', secure: cfg.production, maxAge: 30 * 864e5 },
}));

app.use('/auth', rateLimit({ windowMs: 15 * 60e3, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }));
// Protección CSRF: toda escritura autenticada debe traer un header que un formulario de otro sitio no puede enviar.
app.use((req, res, next) => {
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (write && (req.path.startsWith('/api/') || req.path === '/auth/logout') && req.get('x-propdesk') !== '1') return res.status(403).json({ error: 'Solicitud rechazada (CSRF).' });
  next();
});

app.use(auth);
app.use(accounts);
app.use(properties);
app.use(conversations);
app.use(whatsapp);
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

// Archivos estáticos: solo el frontend (nunca server/, .env ni data/).
const root = path.resolve(new URL('../..', import.meta.url).pathname);

app.use('/css', express.static(path.join(root, 'css'), { maxAge: cfg.production ? '1h' : 0 }));
app.use('/js', express.static(path.join(root, 'js'), { maxAge: cfg.production ? '1h' : 0 }));
app.get('/', (req, res) => res.sendFile(path.join(root, 'index.html')));

app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[error]', req.method, req.path, err);
  res.status(status).json({ error: status === 413 ? 'Las fotos son demasiado pesadas.' : status >= 500 ? 'Error interno del servidor.' : err.message, code: err.code });
});

const server = app.listen(cfg.port, () => {
  console.log(`PropDesk escuchando en ${cfg.baseUrl} (puerto ${cfg.port})`);
  console.log('Integraciones:', Object.entries(enabled).map(([k, v]) => `${k}=${v ? 'sí' : 'no'}`).join(' '));
  if (cfg.netlifyProxySecret) console.log('Proxy de Netlify: huella de NETLIFY_PROXY_SECRET =', secretFingerprint(cfg.netlifyProxySecret));
});

// Apagado ordenado (Docker/Kubernetes envían SIGTERM)
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  console.log(`[${sig}] cerrando…`);
  server.close(() => pool.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10000).unref();
});
