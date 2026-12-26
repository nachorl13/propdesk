# PropDesk

Sistema de gestión para inmobiliarias (SaaS multi-inmobiliaria). Incluye métricas, catálogo de propiedades con fotos, publicación en Facebook, envío por WhatsApp, análisis de rendimiento y una bandeja de mensajes (mini CRM) con etiquetas y seguimientos.

- **Frontend:** SPA en HTML, CSS y JavaScript vanilla (`index.html`, `css/`, `js/`). No tiene paso de build.
- **Backend:** Node.js 22 + Express 5 + PostgreSQL 16 (`server/`).
- **Despliegue:** Docker y docker-compose.

## Puesta en marcha

### Producción con Docker (recomendado)

```bash
cp .env.example .env             # completar todos los valores
docker compose up -d --build     # PostgreSQL + PropDesk + Caddy (HTTPS automático con Let's Encrypt)
docker compose logs -f app
```

La guía paso a paso para el lanzamiento está en **[LANZAMIENTO.md](LANZAMIENTO.md)**. Con `NODE_ENV=production` el servidor no arranca si falta un secreto o si `BASE_URL` no usa https. Si faltan Meta o SMTP, arranca con esas funciones desactivadas y lo avisa en el log.

### Render + Neon (sin servidor propio)

Un solo servicio de Render sirve las pantallas y la API desde la misma dirección (producción actual: `https://propdesk-api-0z6d.onrender.com`). La base de datos va en Neon y las fotos se guardan dentro de PostgreSQL (`STORAGE=db`), porque el disco de Render se borra en cada reinicio.

1. En Render: **New → Blueprint** y elegí este repositorio. Toma la configuración de `render.yaml` (Docker, plan gratis, `healthCheckPath: /healthz`).
2. Completá las variables que pide:
   - `DATABASE_URL`: la cadena de conexión de Neon (`postgresql://...?sslmode=require`).
   - `TOKEN_KEY`: 64 caracteres hexadecimales (`openssl rand -hex 32`). No la cambies después, porque cifra los tokens guardados.
   - `BASE_URL`: la dirección que Render le asigna al servicio, con `https://` y sin `/` al final. Render agrega letras al nombre si ya estaba tomado (por ejemplo `propdesk-api-0z6d`), así que copiala del panel. Si no la sabés todavía, poné cualquier `https://` y corregila después del primer deploy.
   - `META_APP_ID`, `META_APP_SECRET`, `SMTP_URL` y `MAIL_FROM` son opcionales para arrancar (ver abajo).
3. Cuando el servicio esté *Live*, abrí `BASE_URL`: tiene que aparecer la pantalla de ingreso. `BASE_URL/healthz` responde `{"ok":true}`.
4. Cada push a `main` redespliega solo.

**Sin Meta o sin SMTP** el servidor arranca igual y avisa en el log: Facebook queda desactivado (no se exige conectarlo para usar el panel), y sin SMTP no se mandan emails, así que las cuentas nuevas quedan verificadas al crearse y los enlaces de recuperación e invitación se escriben en el log de Render. Cargá `SMTP_URL` y `MAIL_FROM` en cuanto puedas: sin verificación cualquiera puede registrarse con un email ajeno. En Meta, las direcciones van con `BASE_URL`: `BASE_URL/auth/facebook/callback` y el webhook `BASE_URL/webhooks/whatsapp`.

El plan gratis se duerme tras 15 minutos sin visitas: el primer pedido después tarda unos 50 segundos.

### Desarrollo

```bash
# PostgreSQL local con usuario/base "propdesk"
cd server
cp .env.example .env             # NODE_ENV=development, BASE_URL=http://localhost:3000
npm install
npm run migrate
npm run dev                      # http://localhost:3000
```

En desarrollo, si no configurás `SMTP_URL`, los emails (verificación, recuperación, invitaciones) se imprimen en la consola con su enlace.

## Cuentas y acceso

- **Registro con email y contraseña:** cada registro crea su inmobiliaria y el usuario queda como dueño. La cuenta se activa al confirmar el email, con un enlace que vence en 48 h (sin `SMTP_URL`, queda activa al crearse).
- **Ingreso:** con email y contraseña, con Google o con Facebook. Si el email coincide, todas las formas de ingreso entran a la misma cuenta.
- **Recuperar contraseña:** se envía un enlace de un solo uso que vence en 1 hora. Al usarlo se cierran las demás sesiones.
- **Equipo:** el dueño o un administrador invita por email a agentes o administradores (la invitación vence en 7 días). Desde Configuración se pueden cambiar roles, quitar personas y cancelar invitaciones.
- **Facebook opcional:** PropDesk se usa sin conectar Facebook; hace falta solo para publicar en una página. Con `REQUIRE_FACEBOOK=true` (y Meta configurado) se vuelve obligatorio conectarlo después de ingresar.
- **Permisos de Facebook en dos pasos:** para entrar o registrarse se piden solo `public_profile` y `email`. Los permisos de páginas (`pages_show_list`, `pages_manage_posts`, `pages_read_engagement`) se piden recién al tocar **Vincular mis páginas** en Configuración, y requieren el caso de uso de páginas en la app de Meta. La página para publicar se elige en ese momento o más tarde.
- **App de Meta para páginas (opcional):** Meta no permite combinar en una app el caso de uso de Facebook Login con "Administrar todo en tu página". Para publicar, creá una segunda app con ese caso de uso y cargá `META_PAGES_APP_ID` y `META_PAGES_APP_SECRET` (y, si usás Facebook Login for Business, `META_PAGES_CONFIG_ID`). **Vincular mis páginas** usa esa app; el login sigue con `META_APP_ID`. En la app de páginas, la URI de redirección es la misma (`BASE_URL/auth/facebook/callback`) y la de eliminación de datos `BASE_URL/facebook/eliminar-datos`.
- **Contraseñas:** se guardan con scrypt (incluido en Node, N=2^15) y deben tener un mínimo de 10 caracteres. Se rechazan las contraseñas comunes y las que contienen el email.
- **Privacidad:** las respuestas no revelan qué emails están registrados (registro duplicado, recuperación y reenvío responden igual).

## Base de datos

El modelo es **multi-inmobiliaria** (multi-tenant): cada tabla de negocio lleva `org_id`, y todas las consultas filtran por la organización de la sesión. Las migraciones están en `server/db/migrations/`. Se aplican en orden y quedan registradas en `schema_migrations`. Un *advisory lock* evita que dos instancias migren a la vez.

```
organizations ─┬─< memberships >── users ──< oauth_identities (google | facebook)
               │                     ├──── facebook_connections (token cifrado, página elegida)
               │                     └───< facebook_pages (token de página cifrado)
               ├──── whatsapp_accounts (phone_number_id, token cifrado)
               ├───< properties ──< property_photos
               │          └──────< social_posts (facebook | whatsapp)
               ├───< contacts ──< conversations ──< messages (in | out, wamid único)
               │                       └──< conversation_tags >── tags
               ├───< invitations (token hasheado, vence en 7 días)
               └──── user_sessions (sesiones de express-session)
users ──< auth_tokens (verificación de email / recuperación, hash SHA-256, un solo uso)
```

| Tabla | Para qué sirve |
|---|---|
| `organizations`, `memberships` | La inmobiliaria y sus usuarios. El rol de cada usuario es `owner`, `admin` o `agent`. |
| `users`, `oauth_identities` | Una persona puede entrar con Google y con Facebook. Si el email coincide, ambas identidades se vinculan a la misma cuenta. |
| `facebook_connections`, `facebook_pages` | Conexión obligatoria con Facebook, páginas administradas y página elegida. |
| `whatsapp_accounts` | Número de WhatsApp Business de cada inmobiliaria. El webhook enruta los mensajes por `phone_number_id`. |
| `properties`, `property_photos` | Propiedades (venta y alquiler juntas) con estados y fechas de publicación y cierre. Las fotos quedan ordenadas por `position`. |
| `contacts`, `conversations`, `messages` | Bandeja de mensajes. El `wa_id` normalizado evita contactos duplicados y el `external_id` único deduplica los reintentos del webhook. |
| `tags`, `conversation_tags` | Etiquetas por inmobiliaria, únicas sin distinguir mayúsculas. |
| `social_posts` | Historial de difusión por propiedad. |
| `auth_tokens`, `invitations` | Enlaces de un solo uso. Solo se guarda el hash SHA-256 del token, nunca el token. |

Además, la base aplica estas reglas:
- Restricciones `CHECK` sobre los tipos, operaciones, monedas y estados.
- Precios y superficies no negativos.
- Una propiedad vendida o alquilada siempre tiene `closed_at`.
- Índices para los listados y filtros más usados.
- Triggers que mantienen `updated_at` al día.

## API

Todas las escrituras de `/api` requieren el header `X-PropDesk: 1` (protección CSRF).

| Método y ruta | Descripción |
|---|---|
| `GET /api/me`, `GET /api/config` | Sesión e integraciones activas |
| `POST /api/auth/signup`, `/login`, `/verify`, `/resend-verification`, `/forgot`, `/reset` | Cuentas con email y contraseña |
| `POST /api/account/password` | Cambiar o crear la contraseña |
| `GET /api/auth/invite/:token`, `POST /api/auth/invite/accept` | Invitaciones |
| `GET /api/team`, `POST /api/team/invites`, `PATCH`/`DELETE /api/team/members/:id` | Gestión del equipo |
| `GET /api/bootstrap` | Carga inicial: propiedades, conversaciones y etiquetas |
| `POST /api/properties`, `PUT /api/properties/:id` | Alta y edición. Las fotos nuevas viajan como data URL y las existentes como URL |
| `PATCH /api/properties/:id/status`, `DELETE /api/properties/:id` | Cambio de estado y baja |
| `POST /api/properties/:id/facebook` | Publica en la página elegida (1 a 10 fotos) |
| `POST /api/properties/:id/whatsapp` | Envía la propiedad a un número y la registra en su conversación |
| `GET /api/conversations?since=` | Sincronización incremental (polling cada 20 s) |
| `POST /api/conversations`, `PATCH /api/conversations/:id`, `DELETE …` | Alta manual, estado, destacado, leído, seguimiento, notas y etiquetas |
| `POST /api/conversations/:id/messages` | Respuesta. En las conversaciones de WhatsApp se envía por la Cloud API |
| `PUT` y `DELETE /api/whatsapp/account` | Conectar o desconectar el número de WhatsApp (valida los datos contra Meta) |
| `PATCH /api/org` | Renombrar la inmobiliaria |
| `GET` y `POST /webhooks/whatsapp` | Verificación y eventos de WhatsApp (firma HMAC-SHA256) |
| `GET /healthz` | Health check que incluye la conexión a PostgreSQL |

### API pública (para el sitio web de la inmobiliaria)

Tiene CORS abierto y no usa cookies. El `slug` aparece en **Configuración**.

- `GET /api/public/:slug/properties?operation=Venta&type=Casa`: propiedades publicadas y reservadas.
- `GET /api/public/:slug/properties/:id`: ficha de la propiedad. Cada visita suma a la métrica de conversión.
- `POST /api/public/:slug/inquiries` con `{ name, email | phone, message, propertyId? }`: crea una conversación del canal Web. Está limitada a 10 consultas por hora por IP y tiene un honeypot (`website`).

## Seguridad

- OAuth 2.0 con `state` anti-CSRF y regeneración de sesión al iniciar sesión.
- Las sesiones se guardan en PostgreSQL. La cookie es `httpOnly` y `sameSite=lax`, y además `secure` en producción.
- Los tokens de Meta se cifran con AES-256-GCM (`TOKEN_KEY`) y nunca se envían al navegador.
- Helmet agrega una CSP estricta (sin scripts inline), `frame-ancestors 'none'` y HSTS en producción.
- Hay rate limiting global, otro para `/auth` y otro para consultas públicas.
- Las fotos se validan por *magic bytes* (JPEG, PNG o WebP; hasta 8 MB cada una) y se guardan con nombres aleatorios.
- Aislamiento entre inmobiliarias: toda lectura y escritura filtra por `org_id`.

## Configuración de Meta y Google

1. **Google Cloud Console** → Credenciales → ID de cliente OAuth (aplicación web). Registrá la URI de redirección `BASE_URL/auth/google/callback`.
2. **Meta for Developers** → creá una app de tipo Empresa y agregá *Inicio de sesión con Facebook* con la URI de redirección `BASE_URL/auth/facebook/callback`.
   - Permisos que usa PropDesk: `public_profile`, `email`, `pages_show_list`, `pages_manage_posts` y `pages_read_engagement`.
   - Para que los usen personas que no sean administradoras ni testers de la app, Meta exige **App Review** y la **verificación del negocio**.
3. **WhatsApp:** agregá el producto a la misma app.
   - Configurá el webhook `BASE_URL/webhooks/whatsapp` con tu `WHATSAPP_VERIFY_TOKEN` y suscribí el campo `messages`.
   - Cada inmobiliaria carga en PropDesk (Configuración) el ID de su número y un token de usuario del sistema.
   - Limitación de Meta: fuera de la ventana de 24 h desde el último mensaje del cliente, solo se pueden enviar plantillas aprobadas. La API tampoco permite publicar en Estados.

## Antes de lanzar (checklist)

- [ ] Dominio con HTTPS y `BASE_URL` definitivo, registrado en Google y en Meta.
- [ ] `SESSION_SECRET` y `TOKEN_KEY` generados y guardados en un gestor de secretos.
- [ ] SMTP configurado (`SMTP_URL`, `MAIL_FROM`) y dominio con SPF/DKIM para que los emails no vayan a spam.
- [ ] App de Meta en modo *Live*, con App Review aprobado y negocio verificado.
- [ ] Pantalla de consentimiento OAuth de Google publicada.
- [ ] Política de privacidad y términos publicados (Meta y Google los exigen).
- [ ] Backups automáticos con `scripts/backup.sh` en cron (base + fotos, 14 días de retención). Restauración con `scripts/restore.sh`.
- [ ] Monitoreo de `/healthz` y de los logs.

## Próximos pasos sugeridos

1. Que una persona pueda cambiar entre varias inmobiliarias desde la interfaz (la base ya lo soporta con `current_org_id`).
2. Guardar las fotos en S3 o R2 en lugar del disco (`server/src/storage.js` tiene la interfaz lista para reemplazar).
3. Paginación de conversaciones para inmobiliarias con muchos miles de mensajes.
4. Plantillas de WhatsApp, Instagram y Messenger.
