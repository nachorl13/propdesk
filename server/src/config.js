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
    // Para entrar o registrarse alcanza con el perfil y el email (listos en toda app de Meta).
    loginScopes: ['public_profile', 'email'],
    // Los permisos de páginas se piden solo al vincular una página: requieren el caso de uso
    // "Administrar todo en tu página" en la app de Meta, y App Review para usuarios que no son de la app.
    pageScopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'],
    // App de Meta aparte, solo para vincular páginas (caso de uso "Administrar todo en tu página").
    // META_PAGES_CONFIG_ID: id de una configuración de Facebook Login for Business; si está, reemplaza a scope.
    pages: {
      appId: env('META_PAGES_APP_ID'),
      appSecret: env('META_PAGES_APP_SECRET'),
      configId: env('META_PAGES_CONFIG_ID'),
    },
  },
  // true: para usar el panel hay que conectar Facebook. Por defecto no: Facebook solo hace falta para publicar.
  requireFacebook: env('REQUIRE_FACEBOOK') === 'true',
  waVerifyToken: env('WHATSAPP_VERIFY_TOKEN'),
  smtpUrl: env('SMTP_URL'),
  mailFrom: env('MAIL_FROM', 'PropDesk <no-responder@localhost>'),
};

export const enabled = {
  google: !!(cfg.google.id && cfg.google.secret),
  facebook: !!(cfg.meta.appId && cfg.meta.appSecret),
  facebookPagesApp: !!(cfg.meta.pages.appId && cfg.meta.pages.appSecret),
  whatsapp: !!(cfg.meta.appSecret && cfg.waVerifyToken),
  // Sin SMTP no se pueden mandar emails: las cuentas nuevas quedan verificadas al crearse y los enlaces
  // (recuperar contraseña, invitaciones) se escriben en el log del servidor.
  email: !!cfg.smtpUrl,
  facebookPages: !!(cfg.meta.appId && cfg.meta.appSecret) || !!(cfg.meta.pages.appId && cfg.meta.pages.appSecret),
  requireFacebook: !!(cfg.meta.appId && cfg.meta.appSecret) && cfg.requireFacebook,
};

// En producción se exige la configuración crítica: mejor no arrancar que arrancar inseguro.
export function validateConfig() {
  const errors = [], warnings = [];
  if (production) {
    if (cfg.sessionSecret.length < 32) errors.push('SESSION_SECRET debe tener al menos 32 caracteres.');
    if (!/^[0-9a-f]{64}$/i.test(cfg.tokenKey)) errors.push('TOKEN_KEY debe ser de 64 caracteres hexadecimales (32 bytes).');
    if (!cfg.baseUrl.startsWith('https://')) errors.push('BASE_URL debe usar https:// en producción.');
    if (!!cfg.meta.pages.appId !== !!cfg.meta.pages.appSecret) errors.push('META_PAGES_APP_ID y META_PAGES_APP_SECRET van juntos: cargá los dos o ninguno.');
    if (!enabled.facebook) warnings.push('Falta META_APP_ID o META_APP_SECRET: la conexión con Facebook queda desactivada hasta que los cargues.');
    if (!cfg.smtpUrl) warnings.push('Falta SMTP_URL: no se envían emails. Las cuentas nuevas quedan verificadas sin confirmar el email y los enlaces de recuperación e invitación se escriben en este log.');
    if (!['disk', 'db'].includes(cfg.storage)) errors.push('STORAGE debe ser "disk" o "db".');
    if (cfg.smtpUrl && (!/@/.test(cfg.mailFrom) || cfg.mailFrom.includes('localhost'))) errors.push('MAIL_FROM debe ser una dirección real, por ejemplo: PropDesk <hola@tudominio.com>.');
  }
  if (warnings.length) console.warn('Aviso de configuración:\n - ' + warnings.join('\n - '));
  if (errors.length) { console.error('Configuración inválida:\n - ' + errors.join('\n - ')); process.exit(1); }
}
