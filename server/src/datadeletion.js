// Eliminación de datos de usuario (requisito de Meta para el inicio de sesión con Facebook).
//
//   GET  /eliminar-datos                → página pública con instrucciones (URL de instrucciones para Meta)
//   POST /facebook/eliminar-datos       → callback que Meta llama cuando alguien quita la app (URL de devolución de llamada)
//   GET  /eliminar-datos/estado?codigo= → estado del pedido (Meta se lo muestra al usuario)
//
// Qué se borra cuando llega el pedido de Meta:
//   - Siempre: la conexión con Facebook (token cifrado y nombre), sus páginas vinculadas, la identidad de Facebook
//     y la foto de perfil si vino de Facebook.
//   - Si la cuenta no tiene otra forma de entrar (contraseña o Google), se borra la cuenta completa, sus sesiones y
//     las inmobiliarias donde era el único miembro (con sus propiedades, fotos, contactos y conversaciones).
//     Si la inmobiliaria tiene más miembros, se conserva y la propiedad pasa al miembro más antiguo.
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { cfg } from './config.js';
import { q, one, tx } from './db.js';
import { wrap } from './auth.js';
import { remove } from './storage.js';

export const dataDeletion = Router();

/** base64url → Buffer (formato que usa Meta en el signed_request). */
const b64url = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * Valida y abre el signed_request de Meta: "<firma>.<payload>", firmado con HMAC-SHA256 y la clave secreta de la app.
 * Devuelve el payload ({ user_id, algorithm, issued_at, … }) o null si la firma no coincide.
 */
export function parseSignedRequest(signedRequest, appSecret = cfg.meta.appSecret) {
  const [sig, payload] = String(signedRequest || '').split('.', 2);
  if (!sig || !payload || !appSecret) return null;
  const expected = crypto.createHmac('sha256', appSecret).update(payload).digest();
  const given = b64url(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(b64url(payload).toString('utf8'));
    return String(data.algorithm || '').toUpperCase() === 'HMAC-SHA256' && data.user_id ? data : null;
  } catch { return null; }
}

/**
 * Pedido que llega desde la app de páginas (META_PAGES_APP_ID): su id de usuario es otro y solo se usó para
 * vincular páginas, así que se borran las páginas y esa vinculación, sin tocar la cuenta ni el inicio de sesión.
 */
export async function deleteFacebookPagesData(pagesFbUserId) {
  await tx(async c => {
    const ids = (await c.query('SELECT user_id FROM facebook_connections WHERE pages_fb_user_id = $1', [pagesFbUserId])).rows.map(r => r.user_id);
    for (const userId of ids) {
      await c.query('DELETE FROM facebook_pages WHERE user_id = $1', [userId]);
      await c.query('DELETE FROM facebook_connections WHERE user_id = $1 AND fb_user_id IS NULL', [userId]);
      await c.query('UPDATE facebook_connections SET pages_fb_user_id = NULL, selected_page_id = NULL, updated_at = now() WHERE user_id = $1', [userId]);
    }
  });
}

/** Borra todo lo que PropDesk tiene de Facebook sobre ese usuario (y la cuenta si no tiene otra forma de entrar). */
export async function deleteFacebookUserData(fbUserId) {
  const photoKeys = [];
  await tx(async c => {
    const ids = (await c.query(
      `SELECT user_id FROM oauth_identities WHERE provider = 'facebook' AND provider_user_id = $1
       UNION SELECT user_id FROM facebook_connections WHERE fb_user_id = $1`, [fbUserId])).rows.map(r => r.user_id);

    for (const userId of ids) {
      await c.query('DELETE FROM facebook_pages WHERE user_id = $1', [userId]);
      await c.query('DELETE FROM facebook_connections WHERE user_id = $1', [userId]);
      await c.query("DELETE FROM oauth_identities WHERE user_id = $1 AND provider = 'facebook'", [userId]);
      await c.query("UPDATE users SET picture_url = NULL WHERE id = $1 AND (picture_url ~ 'fbcdn\\.net|fbsbx\\.com|facebook\\.com')", [userId]);

      const user = (await c.query('SELECT password_hash FROM users WHERE id = $1', [userId])).rows[0];
      const otherLogins = (await c.query('SELECT 1 FROM oauth_identities WHERE user_id = $1', [userId])).rowCount;
      if (!user || user.password_hash || otherLogins) continue; // la cuenta sigue existiendo con otro inicio de sesión

      // Sin otra forma de entrar: se borra la cuenta completa.
      const orgs = (await c.query(
        `SELECT m.org_id, (SELECT count(*) FROM memberships x WHERE x.org_id = m.org_id) AS members
         FROM memberships m WHERE m.user_id = $1`, [userId])).rows;
      for (const o of orgs) {
        if (+o.members === 1) {
          photoKeys.push(...(await c.query('SELECT storage_key FROM property_photos WHERE org_id = $1', [o.org_id])).rows.map(r => r.storage_key));
          await c.query('DELETE FROM organizations WHERE id = $1', [o.org_id]); // borra en cascada propiedades, contactos, etc.
        } else if (!(await c.query("SELECT 1 FROM memberships WHERE org_id = $1 AND user_id <> $2 AND role = 'owner'", [o.org_id, userId])).rowCount) {
          // La inmobiliaria se queda sin dueño: pasa al miembro más antiguo (preferentemente un admin).
          await c.query(`UPDATE memberships SET role = 'owner' WHERE (org_id, user_id) = (
            SELECT org_id, user_id FROM memberships WHERE org_id = $1 AND user_id <> $2
            ORDER BY (role = 'admin') DESC, created_at LIMIT 1)`, [o.org_id, userId]);
        }
      }
      await c.query("DELETE FROM user_sessions WHERE sess->>'uid' = $1", [userId]);
      await c.query('DELETE FROM users WHERE id = $1', [userId]); // borra en cascada membresías, tokens, etc.
    }
  });
  // Las fotos viven fuera de las tablas de propiedades (disco o photo_blobs): se borran después del commit.
  if (photoKeys.length) await remove(photoKeys).catch(e => console.error('[eliminar-datos] fotos', e.message));
}

// ---------- Páginas ----------
export const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const contactEmail = () => process.env.CONTACT_EMAIL || (cfg.mailFrom.match(/<([^>]+@[^>]+)>/)?.[1] ?? (/^[^\s<>]+@[^\s<>]+$/.test(cfg.mailFrom) ? cfg.mailFrom : ''));
export const page = (title, body) => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · PropDesk</title>
<style>body{margin:0;font-family:system-ui,sans-serif;background:#F5F6F8;color:#111827;line-height:1.6}
main{max-width:720px;margin:0 auto;padding:48px 24px}h1{font-size:28px;margin:0 0 16px}h2{font-size:18px;margin:28px 0 8px}
.caja{background:#fff;border:1px solid #E3E6EA;border-radius:12px;padding:8px 24px 20px}a{color:#0B6E5B}
code{background:#EEF0F3;padding:2px 6px;border-radius:6px}</style></head>
<body><main><h1>${esc(title)}</h1><div class="caja">${body}</div></main></body></html>`;

dataDeletion.get('/eliminar-datos', (req, res) => {
  const email = contactEmail();
  res.set('Cache-Control', 'public, max-age=3600').type('html').send(page('Eliminación de datos de usuario', `
<p>PropDesk permite iniciar sesión con Facebook. Con tu permiso, guardamos tu <strong>nombre</strong>, tu <strong>correo electrónico</strong>,
tu <strong>foto de perfil</strong> y tu <strong>identificador de Facebook</strong> para crear tu cuenta. Si conectás tus páginas,
también guardamos, cifrados, los permisos para publicar en ellas.</p>
<h2>Cómo pedir que borremos tus datos</h2>
<p><strong>Desde Facebook</strong> (automático):</p>
<ol>
<li>En Facebook, entrá a <strong>Configuración y privacidad → Configuración → Apps y sitios web</strong>.</li>
<li>Buscá <strong>PropDesk</strong> y tocá <strong>Eliminar</strong>.</li>
<li>Facebook nos avisa y borramos tus datos en el momento. Te da un código para consultar el estado del pedido.</li>
</ol>
${email ? `<p><strong>Por correo:</strong> escribinos a <a href="mailto:${esc(email)}">${esc(email)}</a> desde el correo de tu cuenta, con el asunto “Eliminar mis datos”.</p>` : ''}
<h2>Qué borramos</h2>
<p>Borramos tu conexión con Facebook, tus páginas vinculadas y tu foto de perfil de Facebook. Si tu cuenta de PropDesk no tiene otra forma de
entrar (contraseña o Google), borramos la cuenta completa, y también la inmobiliaria si eras su único miembro, con sus propiedades, fotos y consultas.
Los pedidos por correo se completan en un máximo de 30 días.</p>`));
});

// Meta envía un POST con el campo signed_request en formato de formulario.
dataDeletion.post('/facebook/eliminar-datos', express.urlencoded({ extended: false, limit: '10kb' }), wrap(async (req, res) => {
  // Puede venir de la app de inicio de sesión o de la app de páginas: cada una firma con su propia clave.
  let data = parseSignedRequest(req.body?.signed_request), fromPagesApp = false;
  if (!data && cfg.meta.pages.appSecret) { data = parseSignedRequest(req.body?.signed_request, cfg.meta.pages.appSecret); fromPagesApp = !!data; }
  if (!data) return res.status(400).json({ error: 'signed_request inválido' });

  const code = crypto.randomBytes(10).toString('hex');
  await q("INSERT INTO data_deletion_requests (code, source) VALUES ($1, 'facebook')", [code]);
  try {
    await (fromPagesApp ? deleteFacebookPagesData : deleteFacebookUserData)(String(data.user_id));
    await q("UPDATE data_deletion_requests SET status = 'completed', completed_at = now() WHERE code = $1", [code]);
  } catch (e) {
    console.error('[eliminar-datos]', e.message);
    await q("UPDATE data_deletion_requests SET status = 'failed' WHERE code = $1", [code]).catch(() => { });
  }
  // Respuesta que exige Meta: URL de seguimiento y código de confirmación alfanumérico.
  res.json({ url: `${cfg.baseUrl}/eliminar-datos/estado?codigo=${code}`, confirmation_code: code });
}));

dataDeletion.get('/eliminar-datos/estado', wrap(async (req, res) => {
  const code = String(req.query.codigo || '');
  const r = /^[0-9a-f]{20}$/.test(code) ? await one('SELECT status, created_at, completed_at FROM data_deletion_requests WHERE code = $1', [code]) : null;
  const email = contactEmail();
  const contacto = email ? ` Consultas: <a href="mailto:${esc(email)}">${esc(email)}</a>.` : '';
  const texto = !r ? 'No encontramos ese código. Revisá que esté completo.'
    : r.status === 'completed' ? `Tus datos fueron eliminados el ${r.completed_at.toLocaleDateString('es-AR')}.`
    : r.status === 'failed' ? 'Recibimos tu pedido pero hubo un problema al procesarlo. Lo vamos a completar manualmente en un máximo de 30 días.'
    : 'Recibimos tu pedido y lo estamos procesando.';
  res.set('Cache-Control', 'no-store').type('html').send(page('Estado de tu pedido de eliminación', `
<p>Código: <code>${esc(code || '—')}</code></p><p>${esc(texto)}${contacto}</p>`));
}));
