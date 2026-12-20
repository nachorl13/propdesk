// Bandeja de mensajes: conversaciones, mensajes y etiquetas.
import { Router } from 'express';
import { q, one, tx } from './db.js';
import { requireFacebook, wrap } from './auth.js';
import { loadProperties, loadConversations, loadTags } from './queries.js';
import { sendWhatsApp } from './whatsapp.js';
import { toWaId } from './phone.js';

export const conversations = Router();
const CHANNELS = ['Web', 'WhatsApp', 'Email', 'Portal', 'Teléfono', 'Facebook'];
const STATUSES = ['Nuevo', 'Respondido', 'En seguimiento', 'Cerrado'];

// Carga inicial del panel: todo lo que necesita el frontend en una sola llamada.
conversations.get('/api/bootstrap', requireFacebook, wrap(async (req, res) => {
  const serverTime = new Date().toISOString();
  const [props, convs, tagset] = await Promise.all([loadProperties(req.ctx.orgId), loadConversations(req.ctx.orgId), loadTags(req.ctx.orgId)]);
  res.json({ props, convs, tagset, serverTime });
}));

// Sincronización incremental (polling): conversaciones modificadas desde `since`.
conversations.get('/api/conversations', requireFacebook, wrap(async (req, res) => {
  const serverTime = new Date(Date.now() - 2000).toISOString(); // margen para escrituras concurrentes
  const since = req.query.since && !isNaN(Date.parse(req.query.since)) ? req.query.since : null;
  res.json({ convs: await loadConversations(req.ctx.orgId, { since }), serverTime });
}));

conversations.post('/api/conversations', requireFacebook, wrap(async (req, res) => {
  const b = req.body || {}, orgId = req.ctx.orgId;
  const name = String(b.name || '').trim().slice(0, 120), text = String(b.text || '').trim().slice(0, 5000);
  if (!name || !text) return res.status(400).json({ error: 'Completá el nombre y el mensaje.' });
  if (!CHANNELS.includes(b.channel)) return res.status(400).json({ error: 'Canal inválido.' });
  const pid = b.pid ? (await one('SELECT id FROM properties WHERE id = $1 AND org_id = $2', [+b.pid, orgId]))?.id ?? null : null;
  const wa = toWaId(b.phone);
  const id = await tx(async c => {
    const contact = wa
      ? (await c.query(`INSERT INTO contacts (org_id, name, email, phone, wa_id) VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (org_id, wa_id) WHERE wa_id IS NOT NULL DO UPDATE SET email = COALESCE(NULLIF(contacts.email, ''), EXCLUDED.email) RETURNING id`, [orgId, name, String(b.email || '').slice(0, 200), String(b.phone).slice(0, 40), wa])).rows[0]
      : (await c.query('INSERT INTO contacts (org_id, name, email, phone) VALUES ($1, $2, $3, $4) RETURNING id', [orgId, name, String(b.email || '').slice(0, 200), String(b.phone || '').slice(0, 40)])).rows[0];
    const conv = (await c.query("INSERT INTO conversations (org_id, contact_id, property_id, channel, status, unread) VALUES ($1, $2, $3, $4, 'Nuevo', false) RETURNING id", [orgId, contact.id, pid, b.channel])).rows[0];
    await c.query("INSERT INTO messages (conversation_id, org_id, direction, body, via, sent_by) VALUES ($1, $2, 'in', $3, 'manual', $4)", [conv.id, orgId, text, req.ctx.user.id]);
    return conv.id;
  });
  res.status(201).json({ conversation: (await loadConversations(orgId, { id }))[0] });
}));

// Actualización parcial: estado, destacado, leído, seguimiento, notas y etiquetas.
conversations.patch('/api/conversations/:id', requireFacebook, wrap(async (req, res) => {
  const b = req.body || {}, id = +req.params.id, orgId = req.ctx.orgId;
  const sets = [], vals = [id, orgId];
  const set = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if ('status' in b) { if (!STATUSES.includes(b.status)) return res.status(400).json({ error: 'Estado inválido.' }); set('status', b.status); }
  if ('starred' in b) set('starred', !!b.starred);
  if ('unread' in b) set('unread', !!b.unread);
  if ('followUp' in b) { if (b.followUp && !/^\d{4}-\d{2}-\d{2}$/.test(b.followUp)) return res.status(400).json({ error: 'Fecha inválida.' }); set('follow_up', b.followUp || null); }
  if ('notes' in b) set('notes', String(b.notes || '').slice(0, 5000));
  const ok = await tx(async c => {
    const r = await c.query(`UPDATE conversations SET ${sets.length ? sets.join(', ') : 'updated_at = now()'} WHERE id = $1 AND org_id = $2`, vals);
    if (!r.rowCount) return false;
    if (Array.isArray(b.tags)) {
      const names = [...new Set(b.tags.map(t => String(t).trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
      for (const n of names) await c.query('INSERT INTO tags (org_id, name) VALUES ($1, $2) ON CONFLICT (org_id, lower(name)) DO NOTHING', [orgId, n]);
      const ids = (await c.query('SELECT id FROM tags WHERE org_id = $1 AND lower(name) = ANY($2::text[])', [orgId, names.map(n => n.toLowerCase())])).rows.map(r => r.id);
      await c.query('DELETE FROM conversation_tags WHERE conversation_id = $1 AND NOT (tag_id = ANY($2::bigint[]))', [id, ids]);
      for (const t of ids) await c.query('INSERT INTO conversation_tags (conversation_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, t]);
      await c.query('UPDATE conversations SET updated_at = now() WHERE id = $1', [id]);
    }
    return true;
  });
  if (!ok) return res.status(404).json({ error: 'La conversación no existe.' });
  res.json({ conversation: (await loadConversations(orgId, { id }))[0], tagset: await loadTags(orgId) });
}));

conversations.delete('/api/conversations/:id', requireFacebook, wrap(async (req, res) => {
  const r = await q('DELETE FROM conversations WHERE id = $1 AND org_id = $2', [+req.params.id, req.ctx.orgId]);
  if (!r.rowCount) return res.status(404).json({ error: 'La conversación no existe.' });
  res.json({ ok: true });
}));

// Respuesta del agente. En conversaciones de WhatsApp se envía por la Cloud API antes de guardarla.
conversations.post('/api/conversations/:id/messages', requireFacebook, wrap(async (req, res) => {
  const id = +req.params.id, orgId = req.ctx.orgId, text = String(req.body?.text || '').trim().slice(0, 4096);
  if (!text) return res.status(400).json({ error: 'El mensaje está vacío.' });
  const conv = await one('SELECT c.channel, ct.wa_id, ct.phone FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.id = $1 AND c.org_id = $2', [id, orgId]);
  if (!conv) return res.status(404).json({ error: 'La conversación no existe.' });
  let wamid = null, via = 'manual';
  const to = conv.wa_id || toWaId(conv.phone);
  if (conv.channel === 'WhatsApp' && to) { wamid = await sendWhatsApp(req.ctx.wa, to, { text }); via = 'whatsapp'; }
  await tx(async c => {
    await c.query("INSERT INTO messages (conversation_id, org_id, direction, body, via, external_id, delivery_status, sent_by) VALUES ($1, $2, 'out', $3, $4, $5, $6, $7)",
      [id, orgId, text, via, wamid, wamid ? 'sent' : null, req.ctx.user.id]);
    await c.query("UPDATE conversations SET last_message_at = now(), unread = false, status = CASE WHEN status = 'Nuevo' THEN 'Respondido' ELSE status END WHERE id = $1", [id]);
  });
  res.json({ conversation: (await loadConversations(orgId, { id }))[0], sent: via === 'whatsapp' });
}));
