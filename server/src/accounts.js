// Cuentas con email y contraseña, verificación de email, recuperación de contraseña y equipo (invitaciones).
import crypto from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { cfg, enabled } from './config.js';
import { q, one, tx } from './db.js';
import { requireAuth, requireRole, login, wrap } from './auth.js';
import { createOrgFor, loadContext, publicUser } from './users.js';
import { hashPassword, verifyPassword, passwordProblem } from './passwords.js';
import { sendMail } from './mail.js';

export const accounts = Router();

const strict = rateLimit({ windowMs: 15 * 60e3, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' } });
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const normEmail = e => String(e || '').trim().toLowerCase().slice(0, 254);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const newToken = () => { const token = crypto.randomBytes(32).toString('base64url'); return { token, hash: sha(token) }; };

async function issueToken(c, userId, purpose, hours) {
  const { token, hash } = newToken();
  await c.query('UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL', [userId, purpose]);
  await c.query('INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, $3, now() + make_interval(hours => $4))', [hash, userId, purpose, hours]);
  return token;
}
async function consumeToken(c, token, purpose) {
  const r = await c.query('UPDATE auth_tokens SET used_at = now() WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now() RETURNING user_id', [sha(String(token || '')), purpose]);
  return r.rows[0]?.user_id || null;
}
const sendVerification = (email, name, token) => sendMail({
  to: email, subject: 'Confirmá tu email en PropDesk', title: `Hola ${name.split(' ')[0]}, confirmá tu email`,
  body: 'Para activar tu cuenta de PropDesk, confirmá que este email es tuyo. El enlace vence en 48 horas.',
  button: 'Confirmar email', url: `${cfg.baseUrl}/?verify=${token}`,
});
// Cierra todas las sesiones abiertas de un usuario (por ejemplo, al cambiar la contraseña).
const dropSessions = (c, userId, keepSid = null) => c.query("DELETE FROM user_sessions WHERE sess->>'uid' = $1 AND ($2::text IS NULL OR sid <> $2)", [userId, keepSid]);

async function inviteByToken(c, token) {
  return (await c.query(`SELECT i.*, o.name AS org_name FROM invitations i JOIN organizations o ON o.id = i.org_id
    WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.expires_at > now()`, [sha(String(token || ''))])).rows[0] || null;
}
async function acceptInvite(c, inv, userId) {
  await c.query('INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (org_id, user_id) DO NOTHING', [inv.org_id, userId, inv.role]);
  await c.query('UPDATE invitations SET accepted_at = now() WHERE id = $1', [inv.id]);
  await c.query('UPDATE users SET current_org_id = $2 WHERE id = $1', [userId, inv.org_id]);
}

// ---------- Registro ----------
accounts.post('/api/auth/signup', strict, wrap(async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 120), email = normEmail(b.email), orgName = String(b.orgName || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'Ingresá tu nombre.' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Ingresá un email válido.' });
  const problem = passwordProblem(b.password, email);
  if (problem) return res.status(400).json({ error: problem });
  const hash = await hashPassword(b.password);
  const result = await tx(async c => {
    const inv = b.inviteToken ? await inviteByToken(c, b.inviteToken) : null;
    if (b.inviteToken && !inv) return { error: 'La invitación no es válida o ya venció.' };
    if (inv && inv.email.toLowerCase() !== email) return { error: 'Usá el mismo email al que llegó la invitación.' };
    if (!inv && !orgName) return { error: 'Ingresá el nombre de tu inmobiliaria.' };
    const existing = (await c.query('SELECT id, email_verified_at FROM users WHERE lower(email) = $1', [email])).rows[0];
    if (existing) return { exists: true };
    // El link de invitación ya prueba que el email es suyo. Sin SMTP no hay forma de confirmar: se da por verificado.
    const verified = !!inv || !enabled.email;
    const u = (await c.query('INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END) RETURNING *', [name, email, hash, verified])).rows[0];
    if (inv) await acceptInvite(c, inv, u.id); else await createOrgFor(c, u, orgName);
    return { user: u, verified, token: verified ? null : await issueToken(c, u.id, 'verify_email', 48) };
  });
  if (result.error) return res.status(400).json({ error: result.error });
  // Respuesta idéntica si el email ya existe, para no revelar qué emails están registrados.
  if (result.exists) {
    await sendMail({ to: email, subject: 'Ya tenés una cuenta en PropDesk', title: 'Ya tenés una cuenta', body: 'Alguien intentó crear una cuenta de PropDesk con este email. Si fuiste vos, ingresá con tu contraseña o recuperala.', button: 'Recuperar contraseña', url: `${cfg.baseUrl}/?forgot=1` }).catch(e => console.error('[mail]', e.message));
    return res.status(201).json({ needsVerification: true });
  }
  if (result.verified) { await login(req, result.user.id); return res.status(201).json({ user: publicUser(await loadContext(result.user.id)) }); }
  await sendVerification(email, name, result.token);
  res.status(201).json({ needsVerification: true });
}));

accounts.post('/api/auth/verify', strict, wrap(async (req, res) => {
  const uid = await tx(async c => {
    const id = await consumeToken(c, req.body?.token, 'verify_email');
    if (id) await c.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [id]);
    return id;
  });
  if (!uid) return res.status(400).json({ error: 'El enlace de verificación no es válido o ya venció. Pedí uno nuevo.' });
  await login(req, uid);
  res.json({ user: publicUser(await loadContext(uid)) });
}));

accounts.post('/api/auth/resend-verification', strict, wrap(async (req, res) => {
  const email = normEmail(req.body?.email);
  const u = await one('SELECT id, name FROM users WHERE lower(email) = $1 AND email_verified_at IS NULL AND password_hash IS NOT NULL', [email]);
  if (u) { const token = await tx(c => issueToken(c, u.id, 'verify_email', 48)); await sendVerification(email, u.name, token); }
  res.json({ ok: true });
}));

// ---------- Inicio de sesión ----------
accounts.post('/api/auth/login', strict, wrap(async (req, res) => {
  const email = normEmail(req.body?.email);
  const u = await one('SELECT id, password_hash, email_verified_at FROM users WHERE lower(email) = $1', [email]);
  const ok = await verifyPassword(String(req.body?.password || ''), u?.password_hash);
  if (!u || !ok) return res.status(401).json({ error: 'Email o contraseña incorrectos.' });
  if (!u.email_verified_at) return res.status(403).json({ error: 'Todavía no confirmaste tu email. Revisá tu bandeja de entrada.', code: 'EMAIL_NOT_VERIFIED' });
  await q('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  await login(req, u.id);
  res.json({ user: publicUser(await loadContext(u.id)) });
}));

// ---------- Recuperación de contraseña ----------
accounts.post('/api/auth/forgot', strict, wrap(async (req, res) => {
  const email = normEmail(req.body?.email);
  const u = await one('SELECT id, name FROM users WHERE lower(email) = $1', [email]);
  if (u) {
    const token = await tx(c => issueToken(c, u.id, 'reset_password', 1));
    await sendMail({ to: email, subject: 'Restablecé tu contraseña de PropDesk', title: 'Restablecé tu contraseña', body: 'Recibimos un pedido para crear una contraseña nueva. El enlace vence en 1 hora. Si no fuiste vos, ignorá este email.', button: 'Crear contraseña nueva', url: `${cfg.baseUrl}/?reset=${token}` });
  }
  res.json({ ok: true }); // siempre la misma respuesta
}));

accounts.post('/api/auth/reset', strict, wrap(async (req, res) => {
  const uid = await tx(async c => {
    const peek = (await c.query("SELECT u.email FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.purpose = 'reset_password' AND t.used_at IS NULL AND t.expires_at > now()", [sha(String(req.body?.token || ''))])).rows[0];
    if (!peek) return { error: 'El enlace no es válido o ya venció. Pedí uno nuevo.' };
    const problem = passwordProblem(req.body?.password, peek.email);
    if (problem) return { error: problem };
    const id = await consumeToken(c, req.body.token, 'reset_password');
    await c.query('UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [id, await hashPassword(req.body.password)]);
    await dropSessions(c, id);
    return { id };
  });
  if (uid.error) return res.status(400).json({ error: uid.error });
  await login(req, uid.id);
  res.json({ user: publicUser(await loadContext(uid.id)) });
}));

accounts.post('/api/account/password', requireAuth, strict, wrap(async (req, res) => {
  const u = req.ctx.user;
  if (u.password_hash && !(await verifyPassword(String(req.body?.current || ''), u.password_hash))) return res.status(400).json({ error: 'La contraseña actual no es correcta.' });
  const problem = passwordProblem(req.body?.password, u.email || '');
  if (problem) return res.status(400).json({ error: problem });
  await tx(async c => {
    await c.query('UPDATE users SET password_hash = $2 WHERE id = $1', [u.id, await hashPassword(req.body.password)]);
    await dropSessions(c, u.id, req.sessionID); // cierra las demás sesiones
  });
  res.json({ user: publicUser(await loadContext(u.id)) });
}));

// ---------- Invitaciones y equipo ----------
accounts.get('/api/auth/invite/:token', wrap(async (req, res) => {
  const inv = await tx(c => inviteByToken(c, req.params.token));
  if (!inv) return res.status(404).json({ error: 'La invitación no es válida o ya venció.' });
  const registered = !!(await one('SELECT 1 FROM users WHERE lower(email) = lower($1)', [inv.email]));
  res.json({ email: inv.email, orgName: inv.org_name, role: inv.role, registered });
}));

// Aceptar estando logueado (por ejemplo, si entró con Google con el mismo email).
accounts.post('/api/auth/invite/accept', requireAuth, wrap(async (req, res) => {
  const ok = await tx(async c => {
    const inv = await inviteByToken(c, req.body?.token);
    if (!inv) return 'La invitación no es válida o ya venció.';
    if (inv.email.toLowerCase() !== String(req.ctx.user.email || '').toLowerCase()) return `Esta invitación es para ${inv.email}. Ingresá con esa cuenta.`;
    await acceptInvite(c, inv, req.ctx.user.id);
    return null;
  });
  if (ok) return res.status(400).json({ error: ok });
  res.json({ user: publicUser(await loadContext(req.ctx.user.id)) });
}));

accounts.get('/api/team', requireAuth, wrap(async (req, res) => {
  const members = (await q(`SELECT u.id, u.name, u.email, u.picture_url, m.role, u.last_login_at FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.org_id = $1 ORDER BY m.role = 'owner' DESC, u.name`, [req.ctx.orgId])).rows;
  const invites = ['owner', 'admin'].includes(req.ctx.role)
    ? (await q('SELECT id, email, role, expires_at, created_at FROM invitations WHERE org_id = $1 AND accepted_at IS NULL ORDER BY created_at DESC', [req.ctx.orgId])).rows : [];
  res.json({ members, invites });
}));

accounts.post('/api/team/invites', requireAuth, requireRole('owner', 'admin'), strict, wrap(async (req, res) => {
  const email = normEmail(req.body?.email), role = req.body?.role === 'admin' ? 'admin' : 'agent';
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Ingresá un email válido.' });
  if (await one('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND lower(u.email) = $2', [req.ctx.orgId, email])) return res.status(409).json({ error: 'Esa persona ya es parte del equipo.' });
  const { token, hash } = newToken();
  await q(`INSERT INTO invitations (org_id, email, role, token_hash, invited_by, expires_at) VALUES ($1, $2, $3, $4, $5, now() + interval '7 days')
    ON CONFLICT (org_id, lower(email)) WHERE accepted_at IS NULL DO UPDATE SET role = EXCLUDED.role, token_hash = EXCLUDED.token_hash, invited_by = EXCLUDED.invited_by, expires_at = EXCLUDED.expires_at, created_at = now()`,
    [req.ctx.orgId, email, role, hash, req.ctx.user.id]);
  await sendMail({ to: email, subject: `${req.ctx.user.name} te invitó a ${req.ctx.user.org_name} en PropDesk`, title: `Sumate a ${req.ctx.user.org_name}`,
    body: `${req.ctx.user.name} te invitó a usar PropDesk como ${role === 'admin' ? 'administrador' : 'agente'}. La invitación vence en 7 días.`, button: 'Aceptar invitación', url: `${cfg.baseUrl}/?invite=${token}` });
  res.status(201).json({ ok: true });
}));

accounts.delete('/api/team/invites/:id', requireAuth, requireRole('owner', 'admin'), wrap(async (req, res) => {
  await q('DELETE FROM invitations WHERE id = $1 AND org_id = $2 AND accepted_at IS NULL', [req.params.id, req.ctx.orgId]);
  res.json({ ok: true });
}));

accounts.patch('/api/team/members/:userId', requireAuth, requireRole('owner'), wrap(async (req, res) => {
  const role = req.body?.role;
  if (!['admin', 'agent'].includes(role)) return res.status(400).json({ error: 'Rol inválido.' });
  const r = await q("UPDATE memberships SET role = $3 WHERE org_id = $1 AND user_id = $2 AND role <> 'owner'", [req.ctx.orgId, req.params.userId, role]);
  if (!r.rowCount) return res.status(400).json({ error: 'No se puede cambiar el rol de ese usuario.' });
  res.json({ ok: true });
}));

accounts.delete('/api/team/members/:userId', requireAuth, requireRole('owner', 'admin'), wrap(async (req, res) => {
  if (req.params.userId === req.ctx.user.id) return res.status(400).json({ error: 'No podés quitarte a vos mismo.' });
  const r = await q("DELETE FROM memberships WHERE org_id = $1 AND user_id = $2 AND role <> 'owner' AND ($3 = 'owner' OR role = 'agent')", [req.ctx.orgId, req.params.userId, req.ctx.role]);
  if (!r.rowCount) return res.status(400).json({ error: 'No se puede quitar a ese usuario.' });
  res.json({ ok: true });
}));
