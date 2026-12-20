// WhatsApp Cloud API: cuenta por inmobiliaria, envío de mensajes y webhook.
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { cfg } from './config.js';
import { q, tx } from './db.js';
import { seal, open } from './crypto.js';
import { gget, gjson, gpost, GraphError } from './graph.js';
import { requireAuth, requireRole, wrap } from './auth.js';
import { loadContext, publicUser } from './users.js';

export const whatsapp = Router();
export const waWebhook = Router(); // va antes del parser JSON y de la sesión

const err = (status, message, code) => Object.assign(new Error(message), { status, code });

// Envía texto o imagen. account: { phone_number_id, token_enc }. Devuelve el wamid.
export async function sendWhatsApp(account, to, { text = '', image = null } = {}) {
  if (!account) throw err(409, 'WhatsApp no está configurado para esta inmobiliaria.', 'WA_NOT_CONFIGURED');
  const token = open(account.token_enc), phoneId = account.phone_number_id;
  try {
    let msg;
    if (image) {
      const f = new FormData();
      f.append('messaging_product', 'whatsapp');
      f.append('file', new Blob([image.buf], { type: image.mime }), 'foto');
      const media = await gpost(`/${phoneId}/media`, f, token);
      msg = { type: 'image', image: { id: media.id, caption: text.slice(0, 1024) } };
    } else {
      msg = { type: 'text', text: { body: text.slice(0, 4096), preview_url: true } };
    }
    const r = await gjson(`/${phoneId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...msg }, token);
    return r.messages?.[0]?.id || null;
  } catch (e) {
    if (e instanceof GraphError && e.code === 131047) throw err(409, 'Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp solo permite enviar una plantilla aprobada.', 'WA_WINDOW_CLOSED');
    if (e instanceof GraphError) throw err(502, 'WhatsApp rechazó el mensaje: ' + e.message);
    throw e;
  }
}

// Configuración de la cuenta (solo owner/admin). Se valida contra la API antes de guardar.
whatsapp.put('/api/whatsapp/account', requireAuth, requireRole('owner', 'admin'), wrap(async (req, res) => {
  const phoneId = String(req.body?.phoneNumberId || '').trim(), token = String(req.body?.token || '').trim();
  if (!/^\d{5,25}$/.test(phoneId) || token.length < 20) return res.status(400).json({ error: 'Completá el ID del número y el token de acceso.' });
  let info;
  try { info = await gget(`/${phoneId}`, { fields: 'display_phone_number,verified_name', access_token: token }); }
  catch (e) { return res.status(400).json({ error: 'Meta rechazó los datos: ' + e.message }); }
  try {
    await q(`INSERT INTO whatsapp_accounts (org_id, phone_number_id, display_phone, token_enc, verified_at) VALUES ($1, $2, $3, $4, now())
      ON CONFLICT (org_id) DO UPDATE SET phone_number_id = EXCLUDED.phone_number_id, display_phone = EXCLUDED.display_phone, token_enc = EXCLUDED.token_enc, verified_at = now()`,
      [req.ctx.orgId, phoneId, info.display_phone_number || '', seal(token)]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ese número ya está vinculado a otra inmobiliaria.' });
    throw e;
  }
  res.json({ user: publicUser(await loadContext(req.ctx.user.id)) });
}));
whatsapp.delete('/api/whatsapp/account', requireAuth, requireRole('owner', 'admin'), wrap(async (req, res) => {
  await q('DELETE FROM whatsapp_accounts WHERE org_id = $1', [req.ctx.orgId]);
  res.json({ user: publicUser(await loadContext(req.ctx.user.id)) });
}));

// ---------- Webhook ----------
waWebhook.get('/webhooks/whatsapp', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && cfg.waVerifyToken && req.query['hub.verify_token'] === cfg.waVerifyToken) return res.send(String(req.query['hub.challenge']));
  res.sendStatus(403);
});

async function ingest(orgId, m, name) {
  const text = m.text?.body ?? m.image?.caption ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type}]`;
  const at = new Date(+m.timestamp * 1000);
  await tx(async c => {
    const contact = (await c.query(`INSERT INTO contacts (org_id, name, phone, wa_id) VALUES ($1, $2, $3, $4)
      ON CONFLICT (org_id, wa_id) WHERE wa_id IS NOT NULL DO UPDATE SET name = CASE WHEN contacts.name LIKE '+%' AND EXCLUDED.name NOT LIKE '+%' THEN EXCLUDED.name ELSE contacts.name END
      RETURNING id`, [orgId, name || '+' + m.from, '+' + m.from, m.from])).rows[0];
    let conv = (await c.query("SELECT id FROM conversations WHERE org_id = $1 AND contact_id = $2 AND channel = 'WhatsApp' ORDER BY last_message_at DESC LIMIT 1", [orgId, contact.id])).rows[0];
    if (!conv) conv = (await c.query("INSERT INTO conversations (org_id, contact_id, channel, status, unread, created_at, last_message_at) VALUES ($1, $2, 'WhatsApp', 'Nuevo', true, $3, $3) RETURNING id", [orgId, contact.id, at])).rows[0];
    const ins = await c.query("INSERT INTO messages (conversation_id, org_id, direction, body, via, external_id, created_at) VALUES ($1, $2, 'in', $3, 'whatsapp', $4, $5) ON CONFLICT (external_id) DO NOTHING", [conv.id, orgId, text, m.id, at]);
    if (ins.rowCount) await c.query("UPDATE conversations SET unread = true, last_message_at = GREATEST(last_message_at, $2), status = CASE WHEN status = 'Cerrado' THEN 'En seguimiento' ELSE status END WHERE id = $1", [conv.id, at]);
  });
}

waWebhook.post('/webhooks/whatsapp', express.raw({ type: '*/*', limit: '2mb' }), wrap(async (req, res) => {
  const sig = String(req.get('x-hub-signature-256') || '');
  const expected = 'sha256=' + crypto.createHmac('sha256', cfg.meta.appSecret || '').update(req.body).digest('hex');
  if (!cfg.meta.appSecret || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return res.sendStatus(401);
  let payload;
  try { payload = JSON.parse(req.body.toString('utf8')); } catch { return res.sendStatus(400); }
  for (const entry of payload.entry || []) for (const ch of entry.changes || []) {
    const v = ch.value || {};
    const acc = (await q('SELECT org_id FROM whatsapp_accounts WHERE phone_number_id = $1', [v.metadata?.phone_number_id])).rows[0];
    if (!acc) continue; // número no registrado en PropDesk
    const names = Object.fromEntries((v.contacts || []).map(c => [c.wa_id, c.profile?.name]));
    for (const m of v.messages || []) await ingest(acc.org_id, m, names[m.from]);
    for (const s of v.statuses || []) {
      if (['sent', 'delivered', 'read', 'failed'].includes(s.status)) await q('UPDATE messages SET delivery_status = $2 WHERE external_id = $1 AND org_id = $3', [s.id, s.status, acc.org_id]);
    }
  }
  res.sendStatus(200);
}));
