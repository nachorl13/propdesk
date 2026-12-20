// Usuarios, organizaciones (inmobiliarias) e identidades OAuth.
import crypto from 'node:crypto';
import { q, one, tx } from './db.js';

const slugify = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'inmobiliaria';
export const uniqueSlug = name => `${slugify(name)}-${crypto.randomBytes(3).toString('hex')}`.replace(/^-/, '').padEnd(3, 'x');

export async function createOrgFor(c, user, orgName) {
  const name = (orgName || '').trim() || `Inmobiliaria de ${user.name.split(' ')[0]}`;
  const org = (await c.query('INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING *', [name, uniqueSlug(name)])).rows[0];
  await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')", [org.id, user.id]);
  await c.query('UPDATE users SET current_org_id = $2 WHERE id = $1', [user.id, org.id]);
  return org;
}

// Busca por identidad del proveedor, luego por email; si no existe, crea usuario + inmobiliaria propia.
export function upsertFromIdentity({ provider, providerId, name, email, picture }) {
  return tx(async c => {
    let u = (await c.query('SELECT u.* FROM oauth_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = $1 AND i.provider_user_id = $2', [provider, providerId])).rows[0];
    if (!u && email) {
      u = (await c.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email])).rows[0];
      // Protección contra toma de cuenta: si alguien registró este email con contraseña sin verificarlo,
      // el proveedor (que sí verificó el email) gana y esa contraseña se descarta.
      if (u && u.password_hash && !u.email_verified_at) await c.query('UPDATE users SET password_hash = NULL WHERE id = $1', [u.id]);
    }
    if (!u) {
      u = (await c.query('INSERT INTO users (name, email, picture_url) VALUES ($1, $2, $3) RETURNING *', [name || email || 'Usuario', email || null, picture || null])).rows[0];
      await createOrgFor(c, u);
    }
    await c.query('INSERT INTO oauth_identities (user_id, provider, provider_user_id, email) VALUES ($1, $2, $3, $4) ON CONFLICT (provider, provider_user_id) DO NOTHING', [u.id, provider, providerId, email || null]);
    await c.query("UPDATE users SET last_login_at = now(), picture_url = COALESCE(picture_url, $2), email = COALESCE(NULLIF(email, ''), $3), email_verified_at = COALESCE(email_verified_at, CASE WHEN $3::text IS NOT NULL THEN now() END) WHERE id = $1", [u.id, picture || null, email || null]);
    return u;
  });
}

// Contexto completo de la sesión: usuario, inmobiliaria, rol, Facebook y WhatsApp.
export async function loadContext(userId) {
  const u = await one(`SELECT u.*, m.role, o.id AS org_id, o.name AS org_name, o.slug AS org_slug
    FROM users u JOIN memberships m ON m.user_id = u.id JOIN organizations o ON o.id = m.org_id
    WHERE u.id = $1 ORDER BY (m.org_id = u.current_org_id) DESC NULLS LAST, m.created_at LIMIT 1`, [userId]);
  if (!u) {
    // Usuario sin inmobiliaria (por ejemplo, lo quitaron de un equipo): se le crea una propia.
    const lone = await one('SELECT * FROM users WHERE id = $1', [userId]);
    if (!lone) return null;
    await tx(c => createOrgFor(c, lone));
    return loadContext(userId);
  }
  const [fb, pages, providers, wa] = await Promise.all([
    one('SELECT * FROM facebook_connections WHERE user_id = $1', [userId]),
    q('SELECT page_id, name, page_token_enc FROM facebook_pages WHERE user_id = $1 ORDER BY name', [userId]).then(r => r.rows),
    q('SELECT provider FROM oauth_identities WHERE user_id = $1', [userId]).then(r => r.rows.map(x => x.provider)),
    one('SELECT phone_number_id, display_phone, token_enc FROM whatsapp_accounts WHERE org_id = $1', [u.org_id]),
  ]);
  return { user: u, orgId: u.org_id, role: u.role, fb, pages, providers, wa };
}

export function publicUser(ctx) {
  const { user: u, fb, pages, providers, wa } = ctx;
  return {
    id: u.id, name: u.name, email: u.email || '', picture: u.picture_url || '',
    providers: [...new Set([...(u.password_hash ? ['password'] : []), ...providers])],
    hasPassword: !!u.password_hash,
    org: { id: u.org_id, name: u.org_name, slug: u.org_slug, role: u.role },
    facebook: {
      connected: !!fb?.user_token_enc,
      name: fb?.name || '',
      pages: pages.map(p => ({ id: p.page_id, name: p.name })),
      pageId: fb?.user_token_enc ? fb.selected_page_id : null,
      missingPermissions: fb?.missing_permissions || [],
    },
    whatsapp: { configured: !!wa, displayPhone: wa?.display_phone || '', phoneNumberId: wa?.phone_number_id || '' },
  };
}
