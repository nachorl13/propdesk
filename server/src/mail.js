// Envío de emails transaccionales (verificación, recuperación, invitaciones) vía SMTP.
// Sin SMTP_URL (solo en desarrollo) los emails se muestran en la consola.
import nodemailer from 'nodemailer';
import { cfg } from './config.js';

const transport = cfg.smtpUrl ? nodemailer.createTransport(cfg.smtpUrl) : null;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout(title, body, button, url) {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Arial,sans-serif;color:#101418">
  <table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
  <table width="100%" style="max-width:520px;background:#fff;border-radius:12px;border-top:8px solid #ffd84a" cellpadding="0" cellspacing="0"><tr><td style="padding:28px">
  <p style="font-weight:800;font-size:18px;margin:0 0 18px">PropDesk</p>
  <h1 style="font-size:22px;margin:0 0 12px">${esc(title)}</h1>
  <p style="font-size:15px;line-height:1.5;margin:0 0 22px">${body}</p>
  <a href="${esc(url)}" style="display:inline-block;background:#101418;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700">${esc(button)}</a>
  <p style="font-size:12px;color:#5b6570;margin:22px 0 0">Si el botón no funciona, copiá este enlace en tu navegador:<br>${esc(url)}</p>
  </td></tr></table></td></tr></table></body></html>`;
}

export async function sendMail({ to, subject, title, body, button, url }) {
  const text = `${title}\n\n${body.replace(/<[^>]+>/g, '')}\n\n${button}: ${url}`;
  if (!transport) { console.log(`\n[mail] (sin SMTP) Para: ${to}\nAsunto: ${subject}\n${text}\n`); return; }
  await transport.sendMail({ from: cfg.mailFrom, to, subject, text, html: layout(title, body, button, url) });
}
