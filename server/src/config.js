// Configuración centralizada a partir de variables de entorno, con validación al arrancar.
const env = (k, d = '') => process.env[k] ?? d;
const v = env('META_API_VERSION', 'v26.0');
const production = env('NODE_ENV') === 'production';

export const cfg = {
  production,
  port: +env('PORT', 3000),
  baseUrl: env('BASE_URL', 'http://localhost:3000').replace(/\/$/, ''),
  databaseUrl: env('DATABASE_URL', 'postgres://propdesk:propdesk@localhost:5432/propdesk'),
  dbSsl: env('DATABASE_SSL') === 'true',
  migrateOnStart: env('MIGRATE_ON_START', 'true') === 'true',
  sessionSecret: env('SESSION_SECRET', production ? '' : 'dev-secret-cambiar'),
  tokenKey: env('TOKEN_KEY'),
  uploadDir: env('UPLOAD_DIR', new URL('../data/uploads', import.meta.url).pathname),
  // disk: fotos en UPLOAD_DIR (VPS con Docker). db: fotos dentro de PostgreSQL (Render, Railway y otros con disco efímero).
  storage: env('STORAGE', 'disk'),
  // Saltos de proxy confiables delante del servidor (1 = Caddy o el balanceador de Render).
  trustProxy: +env('TRUST_PROXY', '1'),
  // Si está definido, solo se aceptan pedidos firmados por el proxy de Netlify (header x-nf-sign).
  netlifyProxySecret: env('NETLIFY_PROXY_SECRET'),
  google: {
    id: env('GOOGLE_CLIENT_ID'),
    secret: env('GOOGLE_CLIENT_SECRET'),
    authUrl: env('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
    tokenUrl: env('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
    userUrl: env('GOOGLE_USERINFO_URL', 'https://openidconnect.googleapis.com/v1/userinfo'),
  },
  meta: {
    appId: env('META_APP_ID'),
    appSecret: env('META_APP_SECRET'),
    dialogUrl: env('META_DIALOG_URL', `https://www.facebook.com/${v}/dialog/oauth`),
    graph: env('META_GRAPH_URL', `https://graph.facebook.com/${v}`),
    scopes: ['public_profile', 'email', 'pages_show_list', 'pages_manage_posts', 'pages_read_engagement'],
  },
  waVerifyToken: env('WHATSAPP_VERIFY_TOKEN'),
  smtpUrl: env('SMTP_URL'),
  mailFrom: env('MAIL_FROM', 'PropDesk <no-responder@localhost>'),
};

export const enabled = {
  google: !!(cfg.google.id && cfg.google.secret),
  facebook: !!(cfg.meta.appId && cfg.meta.appSecret),
  whatsapp: !!(cfg.meta.appSecret && cfg.waVerifyToken),
};

// En producción se exige la configuración crítica: mejor no arrancar que arrancar inseguro.
export function validateConfig() {
  const errors = [];
  if (production) {
    if (cfg.sessionSecret.length < 32) errors.push('SESSION_SECRET debe tener al menos 32 caracteres.');
    if (!/^[0-9a-f]{64}$/i.test(cfg.tokenKey)) errors.push('TOKEN_KEY debe ser de 64 caracteres hexadecimales (32 bytes).');
    if (!cfg.baseUrl.startsWith('https://')) errors.push('BASE_URL debe usar https:// en producción.');
    if (!enabled.facebook) errors.push('META_APP_ID y META_APP_SECRET son obligatorios (la conexión con Facebook es obligatoria).');
    if (!cfg.smtpUrl) errors.push('SMTP_URL es obligatorio (verificación de email, recuperación de contraseña e invitaciones).');
    if (!['disk', 'db'].includes(cfg.storage)) errors.push('STORAGE debe ser "disk" o "db".');
    if (cfg.netlifyProxySecret && cfg.netlifyProxySecret.length < 32) errors.push('NETLIFY_PROXY_SECRET debe tener al menos 32 caracteres.');
    if (!/@/.test(cfg.mailFrom) || cfg.mailFrom.includes('localhost')) errors.push('MAIL_FROM debe ser una dirección real, por ejemplo: PropDesk <hola@tudominio.com>.');
  }
  if (errors.length) { console.error('Configuración inválida:\n - ' + errors.join('\n - ')); process.exit(1); }
}
