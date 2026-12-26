// OAuth 2.0 (Authorization Code) con Google y Facebook, y conexión obligatoria de Facebook.
import crypto from 'node:crypto';
import { Router } from 'express';
import { cfg, enabled } from './config.js';
import { q, tx } from './db.js';
import { seal } from './crypto.js';
import { gget } from './graph.js';
import { upsertFromIdentity, loadContext, publicUser } from './users.js';

export const auth = Router();

const newState = (req, extra = {}) => {
  const state = crypto.randomBytes(24).toString('base64url');
  req.session.oauth = { state, ...extra, at: Date.now() };
  return state;
};
function checkState(req) {
  const o = req.session.oauth;
  delete req.session.oauth;
  if (!o || !req.query.state || o.state !== req.query.state || Date.now() - o.at > 10 * 60e3) return null;
  return o;
}
const PAGES_HELP = 'No se pudieron vincular tus páginas de Facebook. Aceptá todos los permisos y elegí las páginas. Si Facebook muestra "Invalid Scopes", la app de Meta no tiene el caso de uso de páginas: creá una app aparte con "Administrar todo en tu página" y cargala en META_PAGES_APP_ID y META_PAGES_APP_SECRET.';
const fail = (res, msg) => res.redirect('/?error=' + encodeURIComponent(msg));
export const login = (req, uid) => new Promise((ok, ko) => req.session.regenerate(e => { if (e) return ko(e); req.session.uid = uid; req.session.save(e2 => e2 ? ko(e2) : ok()); }));

export const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const requireAuth = wrap(async (req, res, next) => {
  const ctx = req.session.uid && await loadContext(req.session.uid);
  if (!ctx) return res.status(401).json({ app: 'propdesk', error: 'No autenticado' });
  req.ctx = ctx; next();
});
export const requireRole = (...roles) => (req, res, next) => roles.includes(req.ctx.role) ? next() : res.status(403).json({ error: 'No tenés permisos para esta acción.' });
// Con REQUIRE_FACEBOOK=true (y Meta configurado), el uso del panel exige la cuenta de Facebook conectada.
export const requireFacebook = (req, res, next) => requireAuth(req, res, () => {
  if (enabled.requireFacebook && !req.ctx.fb?.user_token_enc) return res.status(403).json({ error: 'Conectá tu cuenta de Facebook para continuar.', code: 'FB_NOT_CONNECTED' });
  next();
});

// ---------- Google ----------
auth.get('/auth/google', (req, res) => {
  if (!enabled.google) return fail(res, 'El inicio de sesión con Google no está configurado.');
  const u = new URL(cfg.google.authUrl);
  u.search = new URLSearchParams({ client_id: cfg.google.id, redirect_uri: cfg.baseUrl + '/auth/google/callback', response_type: 'code', scope: 'openid email profile', state: newState(req), prompt: 'select_account' });
  res.redirect(u.href);
});

auth.get('/auth/google/callback', async (req, res) => {
  if (req.query.error) return fail(res, 'Se canceló el inicio de sesión con Google.');
  if (!checkState(req)) return fail(res, 'La solicitud de inicio de sesión expiró. Probá de nuevo.');
  try {
    const t = await fetch(cfg.google.tokenUrl, { method: 'POST', body: new URLSearchParams({ code: String(req.query.code), client_id: cfg.google.id, client_secret: cfg.google.secret, redirect_uri: cfg.baseUrl + '/auth/google/callback', grant_type: 'authorization_code' }) }).then(r => r.json());
    if (!t.access_token) throw new Error(t.error_description || 'Google no devolvió un token');
    const p = await fetch(cfg.google.userUrl, { headers: { Authorization: 'Bearer ' + t.access_token } }).then(r => r.json());
    if (!p.sub) throw new Error('Perfil de Google inválido');
    if (p.email && p.email_verified === false) return fail(res, 'Tu email de Google no está verificado.');
    const user = await upsertFromIdentity({ provider: 'google', providerId: p.sub, name: p.name, email: p.email, picture: p.picture });
    await login(req, user.id);
    res.redirect('/');
  } catch (e) {
    console.error('[google]', e.message);
    fail(res, 'No se pudo iniciar sesión con Google.');
  }
});

// ---------- Facebook ----------
// Dos apps de Meta posibles:
//   - App de inicio de sesión (META_APP_ID): entrar / registrarse con public_profile y email.
//   - App de páginas (META_PAGES_APP_ID, opcional): solo para vincular páginas. Meta no deja combinar en una
//     misma app el caso de uso de Facebook Login con "Administrar todo en tu página". Sin app de páginas,
//     las páginas se vinculan con la app de inicio de sesión (si tiene esos permisos).
// El id de usuario de Facebook es distinto en cada app (app-scoped): el de la app de páginas se guarda aparte
// (facebook_connections.pages_fb_user_id) y nunca se usa como identidad para entrar.
const fbApp = which => which === 'pages' && enabled.facebookPagesApp
  ? { id: cfg.meta.pages.appId, secret: cfg.meta.pages.appSecret, configId: cfg.meta.pages.configId, name: 'pages' }
  : { id: cfg.meta.appId, secret: cfg.meta.appSecret, configId: '', name: 'login' };
const FB_CALLBACK = () => cfg.baseUrl + '/auth/facebook/callback';

auth.get('/auth/facebook', (req, res) => {
  const mode = req.query.mode === 'connect' ? 'connect' : 'login';
  const pages = mode === 'connect' && req.query.pages === '1';
  if (pages ? !enabled.facebookPages : !enabled.facebook) return fail(res, 'La integración con Facebook no está configurada.');
  if (mode === 'connect' && !req.session.uid) return fail(res, 'Iniciá sesión primero.');
  const app = fbApp(pages ? 'pages' : 'login');
  const params = { client_id: app.id, redirect_uri: FB_CALLBACK(), state: newState(req, { mode, pages, app: app.name }), response_type: 'code' };
  if (app.configId) params.config_id = app.configId; // Facebook Login for Business: los permisos salen de la configuración
  else params.scope = (app.name === 'pages' ? ['public_profile', ...cfg.meta.pageScopes] : [...cfg.meta.loginScopes, ...(pages ? cfg.meta.pageScopes : [])]).join(',');
  if (req.query.rerequest) params.auth_type = 'rerequest';
  const u = new URL(cfg.meta.dialogUrl);
  u.search = new URLSearchParams(params);
  res.redirect(u.href);
});

// Canjea el code por un token de larga duración y lee perfil, permisos y páginas.
async function fbExchange(app, code, fields) {
  const short = await gget('/oauth/access_token', { client_id: app.id, client_secret: app.secret, redirect_uri: FB_CALLBACK(), code });
  const long = await gget('/oauth/access_token', { grant_type: 'fb_exchange_token', client_id: app.id, client_secret: app.secret, fb_exchange_token: short.access_token }).catch(() => ({}));
  const token = long.access_token || short.access_token;
  const me = await gget('/me', { fields, access_token: token });
  const perms = await gget('/me/permissions', { access_token: token });
  const granted = new Set((perms.data || []).filter(p => p.status === 'granted').map(p => p.permission));
  const missing = ['pages_show_list', 'pages_manage_posts'].filter(p => !granted.has(p));
  // Sin pages_show_list no se pueden leer las páginas: se deja intacto lo que ya estaba vinculado.
  const syncPages = granted.has('pages_show_list');
  const pages = syncPages
    ? ((await gget('/me/accounts', { fields: 'id,name,access_token,tasks', limit: 100, access_token: token })).data || []).filter(p => !p.tasks || p.tasks.includes('CREATE_CONTENT'))
    : [];
  const expires = long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null;
  return { token, expires, me, missing, syncPages, pages };
}

async function savePages(c, userId, pages) {
  const ids = pages.map(p => p.id);
  await c.query('DELETE FROM facebook_pages WHERE user_id = $1 AND NOT (page_id = ANY($2::text[]))', [userId, ids]);
  for (const p of pages) {
    await c.query(`INSERT INTO facebook_pages (user_id, page_id, name, page_token_enc, tasks) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (user_id, page_id) DO UPDATE SET name = EXCLUDED.name, page_token_enc = EXCLUDED.page_token_enc, tasks = EXCLUDED.tasks, updated_at = now()`,
      [userId, p.id, p.name, seal(p.access_token), p.tasks || []]);
  }
  await c.query(`UPDATE facebook_connections SET selected_page_id = CASE
      WHEN selected_page_id = ANY($2::text[]) THEN selected_page_id
      WHEN cardinality($2::text[]) = 1 THEN ($2::text[])[1] ELSE NULL END WHERE user_id = $1`, [userId, ids]);
}

auth.get('/auth/facebook/callback', async (req, res) => {
  if (req.query.error) {
    const wantedPages = !!req.session.oauth?.pages;
    delete req.session.oauth;
    return fail(res, wantedPages ? PAGES_HELP : 'Se canceló la conexión con Facebook.');
  }
  const st = checkState(req);
  if (!st) return fail(res, 'La solicitud expiró. Probá de nuevo.');
  try {
    const code = String(req.query.code || '');
    // ---- App de páginas: solo vincula páginas a la cuenta ya iniciada ----
    if (st.app === 'pages') {
      const userId = req.session.uid;
      if (!userId) return fail(res, 'Tu sesión expiró.');
      const r = await fbExchange(fbApp('pages'), code, 'id,name');
      const conflict = await tx(async c => {
        if ((await c.query('SELECT 1 FROM facebook_connections WHERE pages_fb_user_id = $1 AND user_id <> $2', [r.me.id, userId])).rowCount) return true;
        // La fila puede no existir si la persona entró con email y contraseña: se crea sin fb_user_id de inicio de sesión.
        await c.query(`INSERT INTO facebook_connections (user_id, pages_fb_user_id, name, user_token_enc, token_expires_at, missing_permissions)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (user_id) DO UPDATE SET pages_fb_user_id = EXCLUDED.pages_fb_user_id, name = COALESCE(facebook_connections.name, EXCLUDED.name),
            user_token_enc = COALESCE(facebook_connections.user_token_enc, EXCLUDED.user_token_enc),
            token_expires_at = COALESCE(facebook_connections.token_expires_at, EXCLUDED.token_expires_at),
            missing_permissions = EXCLUDED.missing_permissions, updated_at = now()`,
          [userId, r.me.id, r.me.name, seal(r.token), r.expires, r.missing]);
        if (r.syncPages) await savePages(c, userId, r.pages);
        return false;
      });
      if (conflict) return fail(res, 'Esa cuenta de Facebook ya tiene sus páginas vinculadas a otro usuario.');
      if (r.missing.length) return fail(res, PAGES_HELP);
      if (r.syncPages && !r.pages.length) return fail(res, 'Tu cuenta de Facebook no administra ninguna página donde puedas publicar.');
      return res.redirect('/');
    }

    // ---- App de inicio de sesión ----
    const r = await fbExchange(fbApp('login'), code, 'id,name,email,picture.width(200){url}');
    const me = r.me;
    let userId;
    if (st.mode === 'connect') {
      userId = req.session.uid;
      if (!userId) return fail(res, 'Tu sesión expiró.');
    } else {
      userId = (await upsertFromIdentity({ provider: 'facebook', providerId: me.id, name: me.name, email: me.email, picture: me.picture?.data?.url })).id;
    }
    const conflict = await tx(async c => {
      if ((await c.query('SELECT 1 FROM facebook_connections WHERE fb_user_id = $1 AND user_id <> $2', [me.id, userId])).rowCount) return true;
      await c.query(`INSERT INTO facebook_connections (user_id, fb_user_id, name, user_token_enc, token_expires_at, missing_permissions)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (user_id) DO UPDATE SET fb_user_id = EXCLUDED.fb_user_id, name = EXCLUDED.name, user_token_enc = EXCLUDED.user_token_enc,
          token_expires_at = EXCLUDED.token_expires_at,
          missing_permissions = CASE WHEN facebook_connections.pages_fb_user_id IS NULL THEN EXCLUDED.missing_permissions ELSE facebook_connections.missing_permissions END,
          updated_at = now()`,
        [userId, me.id, me.name, seal(r.token), r.expires, r.missing]);
      if (r.syncPages) await savePages(c, userId, r.pages);
      return false;
    });
    if (conflict) return fail(res, 'Esa cuenta de Facebook ya está vinculada a otro usuario.');
    await q('INSERT INTO oauth_identities (user_id, provider, provider_user_id, email) VALUES ($1, $2, $3, $4) ON CONFLICT (provider, provider_user_id) DO NOTHING', [userId, 'facebook', me.id, me.email || null]);
    if (st.mode === 'login') await login(req, userId);
    if (st.pages && r.missing.length) return fail(res, PAGES_HELP);
    res.redirect('/');
  } catch (e) {
    console.error('[facebook]', e.message);
    fail(res, 'No se pudo conectar con Facebook: ' + e.message);
  }
});

auth.post('/auth/logout', (req, res) => req.session.destroy(() => { res.clearCookie('propdesk.sid'); res.json({ ok: true }); }));

auth.get('/api/config', (req, res) => res.json({ app: 'propdesk', features: enabled }));
auth.get('/api/me', requireAuth, (req, res) => res.json({ app: 'propdesk', user: publicUser(req.ctx), features: enabled }));

auth.post('/api/facebook/page', requireAuth, wrap(async (req, res) => {
  const pageId = String(req.body?.pageId || '');
  if (!req.ctx.pages.some(p => p.page_id === pageId)) return res.status(400).json({ error: 'Página inválida.' });
  await q('UPDATE facebook_connections SET selected_page_id = $2, updated_at = now() WHERE user_id = $1', [req.ctx.user.id, pageId]);
  res.json({ user: publicUser(await loadContext(req.ctx.user.id)) });
}));

auth.post('/api/facebook/disconnect', requireAuth, wrap(async (req, res) => {
  await tx(async c => {
    await c.query('UPDATE facebook_connections SET user_token_enc = NULL, selected_page_id = NULL, updated_at = now() WHERE user_id = $1', [req.ctx.user.id]);
    await c.query('DELETE FROM facebook_pages WHERE user_id = $1', [req.ctx.user.id]);
  });
  res.json({ user: publicUser(await loadContext(req.ctx.user.id)) });
}));

auth.patch('/api/org', requireAuth, requireRole('owner', 'admin'), wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name || name.length > 120) return res.status(400).json({ error: 'Nombre inválido.' });
  await q('UPDATE organizations SET name = $2 WHERE id = $1', [req.ctx.orgId, name]);
  res.json({ user: publicUser(await loadContext(req.ctx.user.id)) });
}));
