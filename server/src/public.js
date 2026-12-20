// API pública para el sitio web de la inmobiliaria: listado, ficha y formulario de consulta.
// No usa cookies: se puede llamar desde cualquier dominio (CORS abierto, sin credenciales).
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { cfg } from './config.js';
import { q, one, tx } from './db.js';
import { wrap } from './auth.js';
import { loadProperties } from './queries.js';
import { toWaId } from './phone.js';

export const publicApi = Router();
publicApi.use('/api/public', (req, res, next) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Cache-Control': 'no-store' });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const orgBySlug = slug => one('SELECT id, name FROM organizations WHERE slug = $1', [String(slug)]);
const VISIBLE = ['Publicada', 'Reservada'];
const shape = p => ({
  id: p.id, title: p.title, type: p.type, operation: p.op, price: p.price, currency: p.cur, neighborhood: p.barrio,
  address: p.addr, areaM2: p.area, rooms: p.rooms, bathrooms: p.baths, garages: p.garage, description: p.desc,
  amenities: p.amen, status: p.status, publishedAt: p.publishedAt, photos: p.photos.map(u => cfg.baseUrl + u),
});

publicApi.get('/api/public/:slug/properties', wrap(async (req, res) => {
  const org = await orgBySlug(req.params.slug);
  if (!org) return res.status(404).json({ error: 'Inmobiliaria no encontrada.' });
  const { operation, type } = req.query;
  const list = (await loadProperties(org.id)).filter(p => VISIBLE.includes(p.status) && (!operation || p.op === operation) && (!type || p.type === type));
  res.json({ agency: org.name, properties: list.map(shape) });
}));

publicApi.get('/api/public/:slug/properties/:id', wrap(async (req, res) => {
  const org = await orgBySlug(req.params.slug);
  if (!org) return res.status(404).json({ error: 'Inmobiliaria no encontrada.' });
  // Cada vista de la ficha pública suma una visita (métrica de conversión del panel)
  const r = await q("UPDATE properties SET views = views + 1 WHERE id = $1 AND org_id = $2 AND status = ANY($3::text[]) RETURNING id", [+req.params.id, org.id, VISIBLE]);
  if (!r.rowCount) return res.status(404).json({ error: 'Propiedad no disponible.' });
  res.json({ property: shape((await loadProperties(org.id, +req.params.id))[0]) });
}));

const inquiryLimit = rateLimit({ windowMs: 60 * 60e3, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Demasiadas consultas. Probá más tarde.' } });

publicApi.post('/api/public/:slug/inquiries', inquiryLimit, wrap(async (req, res) => {
  const org = await orgBySlug(req.params.slug);
  if (!org) return res.status(404).json({ error: 'Inmobiliaria no encontrada.' });
  const b = req.body || {};
  if (b.website) return res.status(201).json({ ok: true }); // honeypot anti-spam: los bots completan este campo oculto
  const name = String(b.name || '').trim().slice(0, 120), message = String(b.message || '').trim().slice(0, 3000);
  const email = String(b.email || '').trim().slice(0, 200), phone = String(b.phone || '').trim().slice(0, 40);
  if (!name || !message || (!email && !phone)) return res.status(400).json({ error: 'Completá nombre, mensaje y un email o teléfono.' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Email inválido.' });
  const pid = b.propertyId ? (await one('SELECT id FROM properties WHERE id = $1 AND org_id = $2', [+b.propertyId, org.id]))?.id ?? null : null;
  const wa = toWaId(phone);
  await tx(async c => {
    const contact = wa
      ? (await c.query('INSERT INTO contacts (org_id, name, email, phone, wa_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (org_id, wa_id) WHERE wa_id IS NOT NULL DO UPDATE SET email = COALESCE(NULLIF(contacts.email, \'\'), EXCLUDED.email) RETURNING id', [org.id, name, email, phone, wa])).rows[0]
      : (await c.query('INSERT INTO contacts (org_id, name, email, phone) VALUES ($1, $2, $3, $4) RETURNING id', [org.id, name, email, phone])).rows[0];
    const conv = (await c.query("INSERT INTO conversations (org_id, contact_id, property_id, channel, status, unread) VALUES ($1, $2, $3, 'Web', 'Nuevo', true) RETURNING id", [org.id, contact.id, pid])).rows[0];
    await c.query("INSERT INTO messages (conversation_id, org_id, direction, body, via) VALUES ($1, $2, 'in', $3, 'web')", [conv.id, org.id, message]);
  });
  res.status(201).json({ ok: true });
}));
