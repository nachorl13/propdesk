// Política de privacidad pública (Meta la exige para publicar la app: Configuración de la app → Básica).
//   GET /privacidad
import { Router } from 'express';
import { cfg } from './config.js';
import { esc, contactEmail, page } from './datadeletion.js';

export const legal = Router();

const UPDATED = '23 de diciembre de 2026';

legal.get('/privacidad', (req, res) => {
  const email = contactEmail();
  const owner = process.env.LEGAL_NAME || 'PropDesk';
  const contacto = email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : 'los canales de contacto de PropDesk';
  res.set('Cache-Control', 'public, max-age=3600').type('html').send(page('Política de privacidad', `
<p><em>Última actualización: ${UPDATED}.</em></p>
<p>Esta política explica qué datos trata <strong>${esc(owner)}</strong> (“PropDesk”, “nosotros”) cuando usás el panel PropDesk en
<a href="${esc(cfg.baseUrl)}">${esc(cfg.baseUrl)}</a>, el software con el que las inmobiliarias gestionan propiedades, consultas y publicaciones.</p>

<h2>1. Qué datos recopilamos</h2>
<ul>
<li><strong>Datos de tu cuenta:</strong> nombre, correo electrónico, foto de perfil y, si creás una contraseña, su versión cifrada (nunca la contraseña en texto plano).</li>
<li><strong>Inicio de sesión con Facebook o Google:</strong> con tu permiso, recibimos tu perfil público (nombre, foto e identificador) y tu correo electrónico.
No accedemos a tus publicaciones personales, tus amigos ni tus mensajes.</li>
<li><strong>Páginas de Facebook:</strong> si las conectás, guardamos sus nombres y los permisos para publicar en ellas, cifrados (AES-256-GCM).</li>
<li><strong>Datos de la inmobiliaria:</strong> propiedades, fotos, miembros del equipo y configuración que cargás en el panel.</li>
<li><strong>Consultas de clientes:</strong> nombre, correo, teléfono y mensajes que llegan por el formulario del sitio web de la inmobiliaria o por WhatsApp,
si la inmobiliaria conecta su número.</li>
<li><strong>Datos técnicos:</strong> una cookie de sesión necesaria para mantenerte conectado. No usamos cookies de publicidad ni de seguimiento.</li>
</ul>

<h2>2. Para qué los usamos</h2>
<ul>
<li>Crear tu cuenta, permitirte iniciar sesión y mantenerla segura.</li>
<li>Prestar el servicio: gestionar propiedades, responder consultas y publicar en las páginas que vos elegís, solo cuando lo pedís.</li>
<li>Enviarte correos necesarios del servicio (verificación, recuperación de contraseña e invitaciones).</li>
</ul>
<p>No vendemos tus datos ni los usamos para publicidad.</p>

<h2>3. Con quién los compartimos</h2>
<p>Solo con los proveedores necesarios para que el servicio funcione: Meta (Facebook, Instagram y WhatsApp), Google (inicio de sesión),
el alojamiento del servidor y de la base de datos, y el servicio de envío de correos. Cada uno trata los datos según sus propias políticas.
También podemos compartirlos si una ley o una autoridad competente lo exige.</p>

<h2>4. Cuánto tiempo los conservamos</h2>
<p>Mientras tu cuenta esté activa. Si la eliminás o lo pedís, borramos tus datos según se explica en
<a href="${esc(cfg.baseUrl)}/eliminar-datos">Eliminación de datos de usuario</a>, salvo los que una ley nos obligue a conservar.</p>

<h2>5. Tus derechos</h2>
<p>Podés pedir acceder a tus datos, corregirlos o eliminarlos escribiéndonos a ${contacto}.
También podés quitar PropDesk desde Facebook, en <strong>Configuración → Apps y sitios web</strong>, y borramos automáticamente los datos que obtuvimos de Facebook.</p>
<p>Si estás en Argentina, tenés los derechos de la Ley 25.326 de Protección de Datos Personales. La Agencia de Acceso a la Información Pública,
como órgano de control de esa ley, atiende las denuncias y los reclamos de quienes vean afectados sus derechos.</p>

<h2>6. Seguridad</h2>
<p>Usamos conexiones cifradas (HTTPS), guardamos las contraseñas con un algoritmo de derivación de claves y los permisos de terceros cifrados.
Ningún sistema es completamente seguro, pero aplicamos medidas razonables para proteger tus datos.</p>

<h2>7. Cambios</h2>
<p>Si cambiamos esta política, actualizamos la fecha de arriba. Si el cambio es importante, te avisamos en el panel o por correo.</p>

<h2>8. Contacto</h2>
<p>Por cualquier consulta sobre privacidad: ${contacto}.</p>`));
});
