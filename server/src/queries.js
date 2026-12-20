// Lecturas que devuelven el mismo formato que usa el frontend.
import { q } from './db.js';
import { urlFor } from './storage.js';

const iso = d => (d ? new Date(d).toISOString() : null);

export async function loadProperties(orgId, id = null) {
  const r = await q(`SELECT p.*,
      COALESCE((SELECT json_agg(ph.storage_key ORDER BY ph.position, ph.id) FROM property_photos ph WHERE ph.property_id = p.id), '[]') AS photos,
      COALESCE((SELECT json_agg(json_build_object('net', s.network, 'id', s.external_id, 'url', s.url, 'to', s.target, 'at', s.created_at) ORDER BY s.created_at)
        FROM social_posts s WHERE s.property_id = p.id), '[]') AS social
    FROM properties p WHERE p.org_id = $1 AND ($2::bigint IS NULL OR p.id = $2) ORDER BY p.id`, [orgId, id]);
  return r.rows.map(p => ({
    id: p.id, title: p.title, type: p.type, op: p.operation, price: p.price, cur: p.currency, barrio: p.neighborhood, addr: p.address,
    area: p.area_m2, rooms: p.rooms, baths: p.bathrooms, garage: p.garages, desc: p.description, amen: p.amenities,
    photos: p.photos.map(urlFor), status: p.status, publishedAt: iso(p.published_at), closedAt: iso(p.closed_at), views: p.views,
    social: p.social.map(s => ({ ...s, at: iso(s.at) })),
  }));
}

export async function loadConversations(orgId, { id = null, since = null } = {}) {
  const r = await q(`SELECT c.*, ct.name, ct.email, ct.phone, ct.wa_id,
      COALESCE((SELECT json_agg(t.name ORDER BY t.name) FROM conversation_tags x JOIN tags t ON t.id = x.tag_id WHERE x.conversation_id = c.id), '[]') AS tags,
      COALESCE((SELECT json_agg(json_build_object('from', CASE WHEN m.direction = 'in' THEN 'cliente' ELSE 'agente' END, 'text', m.body, 'at', m.created_at, 'via', m.via, 'status', m.delivery_status) ORDER BY m.created_at, m.id)
        FROM messages m WHERE m.conversation_id = c.id), '[]') AS msgs
    FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.org_id = $1 AND ($2::bigint IS NULL OR c.id = $2) AND ($3::timestamptz IS NULL OR c.updated_at > $3)
    ORDER BY c.last_message_at DESC`, [orgId, id, since]);
  return r.rows.map(c => ({
    id: c.id, pid: c.property_id, name: c.name, email: c.email, phone: c.phone || (c.wa_id ? '+' + c.wa_id : ''),
    channel: c.channel, status: c.status, tags: c.tags, starred: c.starred, unread: c.unread,
    followUp: c.follow_up || '', notes: c.notes, at: iso(c.created_at),
    msgs: c.msgs.length ? c.msgs.map(m => ({ ...m, at: iso(m.at) })) : [{ from: 'cliente', text: '', at: iso(c.created_at) }],
  }));
}

export const loadTags = async orgId => (await q('SELECT name FROM tags WHERE org_id = $1 ORDER BY lower(name)', [orgId])).rows.map(r => r.name);
