// Cliente mínimo para la Graph API de Meta usando fetch nativo (Node 18+).
import { cfg } from './config.js';

export class GraphError extends Error {
  constructor(status, err) {
    super(err?.error_user_msg || err?.message || `Error ${status} de la Graph API`);
    this.status = status; this.code = err?.code; this.subcode = err?.error_subcode;
  }
}

async function parse(r) {
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new GraphError(r.status, j.error);
  return j;
}

export async function gget(pathname, params = {}) {
  const u = new URL(cfg.meta.graph + pathname);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  return parse(await fetch(u));
}

// body: objeto plano (se envía como form-urlencoded) o FormData (multipart, para archivos).
export async function gpost(pathname, body, token) {
  const isForm = body instanceof FormData;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const r = await fetch(cfg.meta.graph + pathname, {
    method: 'POST', headers,
    body: isForm ? body : new URLSearchParams(Object.entries(body).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)])),
  });
  return parse(r);
}

export async function gjson(pathname, json, token) {
  const r = await fetch(cfg.meta.graph + pathname, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(json),
  });
  return parse(r);
}
