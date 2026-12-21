// CRUD de propiedades, fotos y difusión (Facebook / WhatsApp).
import { Router } from 'express';
import { q, one, tx } from './db.js';
import { open } from './crypto.js';
import { requireFacebook, wrap } from './auth.js';
import { loadProperties, loadConversations } from './queries.js';
import { decodeImage, put, read, remove, keyFromUrl, mimeFor } from './storage.js';
import { publishToPage } from './facebook.js';
import { sendWhatsApp } from './whatsapp.js';
import { toWaId } from './phone.js';
import { GraphError } from './graph.js';

export const properties = Router();
properties.use('/api/properties', requireFacebook);

const TYPES = ['Casa', 'Departamento', 'PH', 'Local', 'Oficina', 'Terreno'];
const STATUSES = ['Borrador', 'Publicada', 'Reservada', 'Vendida', 'Alquilada'];
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const int = (v, max = 999) => { const n = Math.round(+v || 0); if (n < 0 || n > max) throw bad('Valor numérico fuera de rango.'); return n; };

// Valida y normaliza el cuerpo que envía el frontend.
function parseProperty(b = {}) {
  const p = {
    title: String(b.title || '').trim().slice(0, 120),
    type: b.type, op: b.op, cur: b.cur,
    price: +b.price, area: +b.area || 0,
    rooms: int(b.rooms), baths: int(b.baths), garage: int(b.garage),
    barrio: String(b.barrio || '').trim().slice(0, 80), addr: String(b.addr || '').trim().slice(0, 160),
    desc: String(b.desc || '').slice(0, 5000),
    amen: (Array.isArray(b.amen) ? b.amen : []).map(a => String(a).slice(0, 40)).slice(0, 30),
    status: b.status || 'Borrador',
  };
  if (!p.title) throw bad('Falta el título.');
  if (!TYPES.includes(p.type)) throw bad('Tipo de propiedad inválido.');
  if (!['Venta', 'Alquiler'].includes(p.op)) throw bad('Operación inválida.');
  if (!['USD', 'ARS'].includes(p.cur)) throw bad('Moneda inválida.');
  if (!(p.price > 0) || p.price > 1e12) throw bad('Precio inválido.');
  if (!(p.area >= 0) || p.area > 1e7) throw bad('Superficie inválida.');
  if (!p.barrio) throw bad('Falta el barrio.');
  if (!STATUSES.includes(p.status)) throw bad('Estado inválido.');
  return p;
}

// Reconciliación de fotos: URLs existentes se conservan/reordenan, data URLs nuevos se guardan, el resto se borra.
async function syncPhotos(c, orgId, propId, list = []) {
  if (list.length > 30) throw bad('Máximo 30 fotos por propiedad.');
  const existing = (await c.query('SELECT id, storage_key FROM property_photos WHERE property_id = $1', [propId])).rows;
  const keep = new Set(), added = [];
  let pos = 0;
  try {
    for (const item of list) {
      const key = keyFromUrl(item);
      if (key) {
        const ex = existing.find(e => e.storage_key === key);
        if (ex && !keep.has(key)) { await c.query('UPDATE property_photos SET position = $2 WHERE id = $1', [ex.id, pos++]); keep.add(key); }
        continue;
      }
      const img = decodeImage(item);
      const k = await put(img.buf, img.mime);
      added.push(k);
      await c.query('INSERT INTO property_photos (property_id, org_id, storage_key, mime_type, size_bytes, position) VALUES ($1, $2, $3, $4, $5, $6)', [propId, orgId, k, img.mime, img.buf.length, pos++]);
    }
  } catch (e) { await remove(added); throw e; }
  const gone = existing.filter(e => !keep.has(e.storage_key));
  if (gone.length) await c.query('DELETE FROM property_photos WHERE id = ANY($1::bigint[])', [gone.map(g => g.id)]);
  return { added, removed: gone.map(g => g.storage_key) };
}

const statusDates = `published_at = CASE WHEN status = 'Publicada' AND published_at IS NULL THEN now() ELSE published_at END,
  closed_at = CASE WHEN status IN ('Vendida', 'Alquilada') THEN COALESCE(closed_at, now()) ELSE NULL END`;

properties.post('/api/properties', wrap(async (req, res) => {
  const p = parseProperty(req.body);
  let files;
  const id = await tx(async c => {
    const r = await c.query(`INSERT INTO properties (org_id, title, type, operation, price, currency, neighborhood, address, area_m2, rooms, bathrooms, garages, description, amenities, status, created_by,
        published_at, closed_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
        CASE WHEN $15 = 'Publicada' THEN now() END, CASE WHEN $15 IN ('Vendida', 'Alquilada') THEN now() END) RETURNING id`,
      [req.ctx.orgId, p.title, p.type, p.op, p.price, p.cur, p.barrio, p.addr, p.area, p.rooms, p.baths, p.garage, p.desc, p.amen, p.status, req.ctx.user.id]);
    files = await syncPhotos(c, req.ctx.orgId, r.rows[0].id, req.body.photos);
    return r.rows[0].id;
  });
  res.status(201).json({ property: (await loadProperties(req.ctx.orgId, id))[0] });
}));

properties.put('/api/properties/:id', wrap(async (req, res) => {
  const p = parseProperty(req.body), id = +req.params.id;
  let files;
  const found = await tx(async c => {
    const r = await c.query(`UPDATE properties SET title = $3, type = $4, operation = $5, price = $6, currency = $7, neighborhood = $8, address = $9, area_m2 = $10,
        rooms = $11, bathrooms = $12, garages = $13, description = $14, amenities = $15, status = $16 WHERE id = $1 AND org_id = $2 RETURNING id`,
      [id, req.ctx.orgId, p.title, p.type, p.op, p.price, p.cur, p.barrio, p.addr, p.area, p.rooms, p.baths, p.garage, p.desc, p.amen, p.status]);
    if (!r.rowCount) return false;
    await c.query(`UPDATE properties SET ${statusDates} WHERE id = $1`, [id]);
    files = await syncPhotos(c, req.ctx.orgId, id, req.body.photos);
    return true;
  });
  if (!found) return res.status(404).json({ error: 'La propiedad no existe.' });
  await remove(files.removed);
  res.json({ property: (await loadProperties(req.ctx.orgId, id))[0] });
}));

properties.patch('/api/properties/:id/status', wrap(async (req, res) => {
  const status = req.body?.status;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Estado inválido.' });
  const r = await q(`UPDATE properties SET status = $3 WHERE id = $1 AND org_id = $2 RETURNING id`, [+req.params.id, req.ctx.orgId, status]);
  if (!r.rowCount) return res.status(404).json({ error: 'La propiedad no existe.' });
  await q(`UPDATE properties SET ${statusDates} WHERE id = $1`, [+req.params.id]);
  res.json({ property: (await loadProperties(req.ctx.orgId, +req.params.id))[0] });
}));

properties.delete('/api/properties/:id', wrap(async (req, res) => {
  const keys = (await q('SELECT storage_key FROM property_photos WHERE property_id = $1 AND org_id = $2', [+req.params.id, req.ctx.orgId])).rows.map(r => r.storage_key);
  const r = await q('DELETE FROM properties WHERE id = $1 AND org_id = $2', [+req.params.id, req.ctx.orgId]);
  if (!r.rowCount) return res.status(404).json({ error: 'La propiedad no existe.' });
  await remove(keys);
  res.json({ ok: true });
}));

// Carga las fotos elegidas (por URL) verificando que pertenezcan a la propiedad.
async function photoFiles(propId, urls, max) {
  const keys = (await q('SELECT storage_key FROM property_photos WHERE property_id = $1 ORDER BY position', [propId])).rows.map(r => r.storage_key);
  const wanted = (Array.isArray(urls) ? urls : []).map(keyFromUrl).filter(k => k && keys.includes(k)).slice(0, max);
  return Promise.all(wanted.map(async k => ({ buf: await read(k), mime: mimeFor(k) })));
}

properties.post('/api/properties/:id/facebook', wrap(async (req, res) => {
  const id = +req.params.id, ctx = req.ctx;
  const prop = await one('SELECT id FROM properties WHERE id = $1 AND org_id = $2', [id, ctx.orgId]);
  if (!prop) return res.status(404).json({ error: 'La propiedad no existe.' });
  const page = ctx.pages.find(p => p.page_id === ctx.fb?.selected_page_id);
  if (!page) return res.status(403).json({ error: 'Elegí en Configuración la página de Facebook donde se publica.', code: 'FB_NO_PAGE' });
  const message = String(req.body?.message || '').trim().slice(0, 5000);
  const files = await photoFiles(id, req.body?.photos, 10);
  if (!message && !files.length) return res.status(400).json({ error: 'La publicación está vacía.' });
  try {
    const postId = await publishToPage({ pageId: page.page_id, token: open(page.page_token_enc), message, files });
    await q('INSERT INTO social_posts (org_id, property_id, network, external_id, url, target, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [ctx.orgId, id, 'facebook', postId, `https://www.facebook.com/${postId}`, page.name, ctx.user.id]);
    res.json({ property: (await loadProperties(ctx.orgId, id))[0], page: page.name });
  } catch (e) {
    if (e instanceof GraphError && e.code === 190) {
      await q('UPDATE facebook_connections SET user_token_enc = NULL WHERE user_id = $1', [ctx.user.id]);
      return res.status(401).json({ error: 'Tu conexión con Facebook venció. Volvé a conectar la cuenta.', code: 'FB_NOT_CONNECTED' });
    }
    if (e instanceof GraphError) return res.status(502).json({ error: 'Facebook rechazó la publicación: ' + e.message });
    throw e;
  }
}));

properties.post('/api/properties/:id/whatsapp', wrap(async (req, res) => {
  const id = +req.params.id, ctx = req.ctx;
  const prop = await one('SELECT id, title FROM properties WHERE id = $1 AND org_id = $2', [id, ctx.orgId]);
  if (!prop) return res.status(404).json({ error: 'La propiedad no existe.' });
  const to = toWaId(req.body?.to);
  if (!to) return res.status(400).json({ error: 'Número inválido: incluí el código de país (ej.: 5491122334455).' });
  const text = String(req.body?.text || '').trim().slice(0, 1024);
  const [image] = req.body?.includePhoto ? await photoFiles(id, (await loadProperties(ctx.orgId, id))[0].photos.slice(0, 1), 1) : [];
  const wamid = await sendWhatsApp(ctx.wa, to, { text, image });
  // Se registra en la conversación del contacto (se crea si no existe)
  const convId = await tx(async c => {
    let conv = req.body?.conversationId ? (await c.query('SELECT c.id, c.contact_id FROM conversations c WHERE c.id = $1 AND c.org_id = $2', [+req.body.conversationId, ctx.orgId])).rows[0] : null;
    if (conv) await c.query('UPDATE contacts SET wa_id = COALESCE(wa_id, $2) WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM contacts WHERE org_id = $3 AND wa_id = $2)', [conv.contact_id, to, ctx.orgId]);
    if (!conv) {
      const contact = (await c.query(`INSERT INTO contacts (org_id, name, phone, wa_id) VALUES ($1, $2, $2, $3)
        ON CONFLICT (org_id, wa_id) WHERE wa_id IS NOT NULL DO UPDATE SET wa_id = EXCLUDED.wa_id RETURNING id`, [ctx.orgId, '+' + to, to])).rows[0];
      conv = (await c.query("SELECT id FROM conversations WHERE org_id = $1 AND contact_id = $2 AND channel = 'WhatsApp' ORDER BY last_message_at DESC LIMIT 1", [ctx.orgId, contact.id])).rows[0]
        || (await c.query("INSERT INTO conversations (org_id, contact_id, property_id, channel, status, unread) VALUES ($1, $2, $3, 'WhatsApp', 'Respondido', false) RETURNING id", [ctx.orgId, contact.id, id])).rows[0];
    }
    await c.query("INSERT INTO messages (conversation_id, org_id, direction, body, via, external_id, delivery_status, sent_by) VALUES ($1, $2, 'out', $3, 'whatsapp', $4, 'sent', $5)",
      [conv.id, ctx.orgId, (image ? '[Foto] ' : '') + text, wamid, ctx.user.id]);
    await c.query("UPDATE conversations SET last_message_at = now(), unread = false, status = CASE WHEN status = 'Nuevo' THEN 'Respondido' ELSE status END WHERE id = $1", [conv.id]);
    const name = (await c.query('SELECT ct.name FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id WHERE cv.id = $1', [conv.id])).rows[0].name;
    await c.query('INSERT INTO social_posts (org_id, property_id, network, external_id, target, created_by) VALUES ($1, $2, $3, $4, $5, $6)', [ctx.orgId, id, 'whatsapp', wamid, name, ctx.user.id]);
    return conv.id;
  });
  res.json({ property: (await loadProperties(ctx.orgId, id))[0], conversation: (await loadConversations(ctx.orgId, { id: convId }))[0] });
}));
