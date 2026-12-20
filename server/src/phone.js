// Normaliza teléfonos al formato de WhatsApp (solo dígitos, con código de país).
// Heurística para Argentina: 10 dígitos (área + número) -> 549 + número; quita el 0 y el 15 iniciales.
export function toWaId(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 12 && d.startsWith('15')) d = d.slice(2);
  if (d.length === 10) d = '549' + d;
  return d.length >= 11 && d.length <= 15 ? d : null;
}
