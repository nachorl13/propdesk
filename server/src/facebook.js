// Publicación en la página de Facebook (Graph API).
import { gpost } from './graph.js';

// files: [{ buf, mime }]. Devuelve el id del post.
export async function publishToPage({ pageId, token, message, link, files = [] }) {
  const blob = f => new Blob([f.buf], { type: f.mime });
  if (!files.length) return (await gpost(`/${pageId}/feed`, link ? { message, link } : { message }, token)).id;
  if (files.length === 1) {
    const f = new FormData();
    f.append('source', blob(files[0]), 'foto');
    if (message) f.append('message', message);
    const r = await gpost(`/${pageId}/photos`, f, token);
    return r.post_id || r.id;
  }
  // Varias fotos: se suben sin publicar y luego se adjuntan a un único post
  const ids = [];
  for (const file of files) {
    const f = new FormData();
    f.append('source', blob(file), 'foto');
    f.append('published', 'false');
    ids.push((await gpost(`/${pageId}/photos`, f, token)).id);
  }
  const body = { message };
  ids.forEach((id, i) => { body[`attached_media[${i}]`] = { media_fbid: id }; });
  return (await gpost(`/${pageId}/feed`, body, token)).id;
}
