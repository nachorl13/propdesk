# Guía de lanzamiento de PropDesk

Esta guía lleva PropDesk desde el .zip hasta producción, en un servidor Linux con Docker. Calculá entre 1 y 2 horas de trabajo, más la espera de la revisión de Meta (App Review), que suele tardar días.

## 1. Requisitos

| Qué | Recomendación |
|---|---|
| Servidor | VPS Linux (Ubuntu 22.04 o 24.04) con 2 GB de RAM y 20 GB de disco. Sirven DigitalOcean, Hetzner, AWS Lightsail o cualquier otro. |
| Dominio | Por ejemplo `app.tuinmobiliaria.com`, con un registro **A** que apunte a la IP del servidor. |
| Software | Docker y el plugin Docker Compose: `curl -fsSL https://get.docker.com \| sh` |
| Puertos | 80 y 443 abiertos (Caddy obtiene el certificado HTTPS solo). |

## 2. Subir el proyecto

```bash
scp propdesk.zip usuario@IP_DEL_SERVIDOR:~
ssh usuario@IP_DEL_SERVIDOR
unzip propdesk.zip && cd propdesk
cp .env.example .env
```

## 3. Secretos

```bash
openssl rand -hex 32   # pegalo en SESSION_SECRET
openssl rand -hex 32   # pegalo en TOKEN_KEY (¡no lo cambies después: cifra los tokens guardados!)
openssl rand -hex 24   # pegalo en POSTGRES_PASSWORD
```

Completá también `DOMAIN` y `WHATSAPP_VERIFY_TOKEN` (un texto cualquiera que inventes) en `.env`.

## 4. Email (obligatorio)

PropDesk envía emails para confirmar cuentas, recuperar contraseñas e invitar al equipo. Necesitás un proveedor SMTP. Hay opciones gratuitas para empezar, como Brevo, Mailgun o Amazon SES. Gmail también sirve, usando una "contraseña de aplicación".

1. Creá la cuenta en el proveedor y verificá tu dominio. El proveedor te indica los registros DNS **SPF** y **DKIM** que tenés que agregar para que los emails no lleguen como spam.
2. Completá en `.env`:
   ```
   SMTP_URL=smtps://USUARIO:CLAVE@SERVIDOR:465
   MAIL_FROM=PropDesk <hola@tudominio.com>
   ```

## 5. Google (inicio de sesión)

1. Entrá a [Google Cloud Console](https://console.cloud.google.com/) y creá un proyecto.
2. Configurá la **Pantalla de consentimiento de OAuth**: tipo *Externo*, nombre PropDesk, logo, y los enlaces a tu política de privacidad y términos. Después publicala.
3. En **Credenciales**, creá un *ID de cliente de OAuth*:
   - Tipo: *Aplicación web*.
   - URI de redirección autorizada: `https://TU_DOMINIO/auth/google/callback`.
4. Copiá el *ID de cliente* y el *Secreto* en `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.

## 6. Meta (Facebook y WhatsApp)

1. En [Meta for Developers](https://developers.facebook.com/), creá una app de tipo **Empresa** y vinculala a tu portfolio comercial.
2. Copiá el **ID de la app** y la **clave secreta** (Configuración → Básica) en `META_APP_ID` y `META_APP_SECRET`.
3. En esa misma pantalla, completá la URL de la política de privacidad, los términos y el ícono.
4. Agregá **Inicio de sesión con Facebook**. En *Configuración*, cargá la URI de redirección OAuth válida: `https://TU_DOMINIO/auth/facebook/callback`.
5. Agregá **WhatsApp**:
   - Registrá el número de la inmobiliaria.
   - En *Configuración → Webhooks*, poné la URL de devolución de llamada `https://TU_DOMINIO/webhooks/whatsapp` y como token de verificación el mismo valor que pusiste en `WHATSAPP_VERIFY_TOKEN`.
   - Suscribí el campo **messages**.
   - En la configuración del negocio, creá un **usuario del sistema** con permiso sobre la app y la cuenta de WhatsApp, y generá su token. Ese token se carga después en PropDesk.
6. **App Review:** pedí acceso avanzado a `pages_show_list`, `pages_manage_posts` y `pages_read_engagement`. Meta pide un video que muestre el flujo: login, conexión de Facebook y publicación de una propiedad.
7. **Verificación del negocio:** completala en la configuración del negocio. Sin ella no se aprueba la revisión.
8. Cuando te aprueben, pasá la app a modo **Live**.

> Mientras la revisión está pendiente, PropDesk ya funciona para las cuentas que sean administradoras, desarrolladoras o testers de la app. Así podés empezar a usarlo con tu propia inmobiliaria.

## 7. Levantar PropDesk

```bash
docker compose up -d --build
docker compose ps                # db, app y caddy en estado "running"/"healthy"
docker compose logs -f app       # debería decir: PropDesk escuchando en https://TU_DOMINIO
curl https://TU_DOMINIO/healthz  # {"ok":true}
```

Las migraciones de la base corren solas al arrancar.

## 8. Primer uso

1. Entrá a `https://TU_DOMINIO` y tocá **Creá una gratis**. Completá tu nombre, el de la inmobiliaria, tu email y una contraseña. Después confirmá el email con el enlace que te llega. También podés entrar directamente con Google o con Facebook.
2. Conectá Facebook (es obligatorio) y elegí la página de la inmobiliaria.
3. En **Configuración**:
   - Poné el nombre de la inmobiliaria.
   - Conectá WhatsApp con el *ID del número de teléfono* y el token del usuario del sistema.
4. Cargá tu primera propiedad con fotos y publicala en Facebook.
5. Mandate un WhatsApp al número de la inmobiliaria y verificá que llegue a **Mensajes**.
6. En **Configuración → Equipo**, invitá a tus agentes por email.

## 9. Backups

```bash
crontab -e
# agregar esta línea (backup diario a las 3:00, conserva 14 días):
0 3 * * * cd ~/propdesk && ./scripts/backup.sh >> backups/backup.log 2>&1
```

Copiá periódicamente la carpeta `backups/` fuera del servidor (por ejemplo, a Google Drive o a S3). Para restaurar: `./scripts/restore.sh backups/db-AAAAMMDD-HHMM.dump`.

## 10. Actualizaciones

```bash
# reemplazar los archivos por la versión nueva (manteniendo .env y backups/)
docker compose up -d --build
```

## 11. Checklist final

- [ ] `https://TU_DOMINIO` abre con candado (HTTPS válido).
- [ ] Funcionan el registro con email (llega el email de confirmación), la recuperación de contraseña y el login con Google y con Facebook.
- [ ] Llega la invitación a un agente de prueba.
- [ ] Se publicó una propiedad de prueba en la página de Facebook.
- [ ] Llegó a la bandeja un WhatsApp de prueba, y la respuesta llegó al celular.
- [ ] Están publicadas la política de privacidad y los términos.
- [ ] La app de Meta está en modo Live, con App Review aprobado.
- [ ] La pantalla de consentimiento de Google está publicada.
- [ ] El backup diario está programado y probado.
- [ ] `/healthz` está monitoreado (por ejemplo con UptimeRobot, que tiene plan gratis).

## Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| No llegan los emails | `SMTP_URL` incorrecto, o el dominio no tiene SPF/DKIM (revisá la carpeta de spam) |
| `Configuración inválida` en los logs | Falta un valor en `.env` o un secreto es demasiado corto |
| Caddy no obtiene el certificado | El DNS todavía no apunta al servidor, o los puertos 80 y 443 están cerrados |
| "URL bloqueada" al entrar con Facebook | La URI de redirección no coincide exactamente con `https://TU_DOMINIO/auth/facebook/callback` |
| `redirect_uri_mismatch` en Google | Lo mismo que arriba, con `/auth/google/callback` |
| No aparecen páginas al conectar Facebook | La cuenta no administra ninguna página, o no se aceptaron los permisos |
| No llegan los WhatsApp | El webhook no está verificado, el campo *messages* no está suscrito o el número no está conectado en Configuración |
| Error de "ventana de 24 h" | Pasaron más de 24 h desde el último mensaje del cliente: Meta solo permite plantillas aprobadas |
