# PropDesk con Netlify (paso a paso)

Netlify solo sirve archivos estáticos: no puede ejecutar el servidor (Node + Express) ni la base de datos (PostgreSQL). Por eso, si subís el proyecto solo a Netlify, aparece el cartel "No se pudo conectar con PropDesk".

Con esta guía cada parte va donde corresponde. Todo se puede empezar gratis.

| Parte | Dónde | Qué hace |
|---|---|---|
| Pantallas (HTML, CSS, JS) | **Netlify** | Es la dirección que usan tus clientes y agentes, por ejemplo `https://propdesk-nacho.netlify.app` |
| Servidor (API, login, Facebook, WhatsApp, emails) | **Render** | Netlify le reenvía por detrás `/api`, `/auth`, `/uploads` y `/webhooks` |
| Base de datos PostgreSQL (y las fotos) | **Neon** | Guarda usuarios, propiedades, fotos y mensajes |

El navegador solo ve la dirección de Netlify. Por eso la sesión (cookie) funciona sin configuración extra. Cada pedido que Netlify reenvía va **firmado** con un secreto, y el servidor rechaza cualquier pedido que no venga de Netlify.

Calculá alrededor de una hora. Necesitás una cuenta de GitHub, porque Netlify y Render toman el código de ahí.

---

## Paso 0. Generá dos secretos

En Windows, abrí **PowerShell** y pegá esto. Ejecutalo **dos veces** y guardá los dos resultados:

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | % { '{0:x2}' -f $_ })
```

- El primero es tu `TOKEN_KEY`: cifra los tokens de Facebook y WhatsApp. **No lo cambies nunca después.**
- El segundo es tu `NETLIFY_PROXY_SECRET`: va en Render y en Netlify, con el mismo valor.

En Mac o Linux podés usar `openssl rand -hex 32`.

## Paso 1. Subí el código a GitHub

1. Entrá a github.com y tocá **New repository**. Ponele de nombre `propdesk`, marcá **Private** y tocá **Create repository**.
2. En la página del repositorio vacío, tocá **uploading an existing file**.
3. Descomprimí `propdesk.zip` y arrastrá **el contenido** de la carpeta `propdesk`, no la carpeta en sí. Tienen que quedar `index.html`, `netlify.toml`, `render.yaml`, `Dockerfile` y las carpetas `css`, `js`, `server` y `scripts` en la raíz del repositorio.
4. Tocá **Commit changes**.

> Nunca subas un archivo `.env` con claves reales. Las claves se cargan en Render y en Netlify, no en el código.

## Paso 2. Creá la base de datos en Neon

1. Entrá a neon.com y creá una cuenta. Tocá **New project**:
   - Name: `propdesk`.
   - Postgres: la versión 16 o más nueva.
   - Region: **AWS US East 1 (N. Virginia)**. Es la misma zona que el servidor de Render y así responde rápido.
2. En **Connect**, copiá la *connection string*. Empieza con `postgresql://` y termina con `?sslmode=require`. Esa es tu `DATABASE_URL`.

El plan gratis de Neon incluye 1 GB por proyecto y no vence. Como PropDesk reduce cada foto a 1280 px, alcanza para unas 3.000 fotos además de los datos.

## Paso 3. Elegí la dirección de Netlify

Decidí ahora cómo se va a llamar el sitio, por ejemplo `propdesk-nacho`. La dirección va a ser `https://propdesk-nacho.netlify.app`, y la vas a necesitar en el paso 4 como `BASE_URL`.

Si después usás un dominio propio, por ejemplo `app.tuinmobiliaria.com`, se cambia en el paso 8.

## Paso 4. Creá el servidor en Render

1. Entrá a render.com, creá una cuenta con GitHub y tocá **New → Blueprint**.
2. Elegí el repositorio `propdesk`. Render lee `render.yaml` y te propone el servicio `propdesk-api`.
3. Completá las variables que te pide:

| Variable | Valor |
|---|---|
| `BASE_URL` | `https://propdesk-nacho.netlify.app`, la dirección de Netlify del paso 3, sin `/` al final |
| `DATABASE_URL` | La connection string de Neon (paso 2) |
| `NETLIFY_PROXY_SECRET` | El segundo secreto del paso 0 |
| `TOKEN_KEY` | El primer secreto del paso 0 |
| `META_APP_ID` y `META_APP_SECRET` | Los de tu app de Meta (paso 6). Son obligatorios: sin ellos el servidor no arranca |
| `SMTP_URL` y `MAIL_FROM` | Los de tu proveedor de email (paso 7) |
| `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` | Opcionales. Si los dejás vacíos, no aparece "Continuar con Google" |

4. Tocá **Apply**. Render construye la imagen Docker y arranca el servidor. Cuando el estado diga **Live**, copiá su dirección, por ejemplo `https://propdesk-api-0z6d.onrender.com` (Render agrega letras al final si el nombre ya estaba tomado: usá la que te muestre). Esa es tu `BACKEND_URL`.
5. Para probarlo, abrí `https://<tu-servicio>.onrender.com/healthz`. Tiene que mostrar `{"ok":true}`. Cualquier otra dirección del servidor responde "Acceso directo no permitido", y eso está bien: solo se entra por Netlify.

Si en los logs ves `Configuración inválida`, te falta una variable o tiene un formato incorrecto. El mensaje dice cuál es.

## Paso 5. Publicá las pantallas en Netlify

1. En netlify.com, tocá **Add new project → Import an existing project → GitHub** y elegí `propdesk`. Netlify detecta solo la configuración de `netlify.toml`: comando `sh scripts/netlify-build.sh` y carpeta `dist`.
2. Antes de publicar, en **Environment variables**, agregá:
   - `BACKEND_URL` = `https://propdesk-api-0z6d.onrender.com` (la dirección de tu servicio en Render).
   - `NETLIFY_PROXY_SECRET` = el mismo valor que pusiste en Render. En "Scopes" dejá marcadas todas las opciones: tiene que incluir **Builds** y **Runtime**.
3. Tocá **Deploy**.
4. En **Project configuration → Change project name**, poné `propdesk-nacho`, el nombre del paso 3.

## Paso 6. Configurá Meta (Facebook)

1. En developers.facebook.com, creá una app de tipo **Empresa**.
2. Copiá el ID y la clave secreta en las variables de Render.
3. Agregá **Inicio de sesión con Facebook** y, en *URI de redirección OAuth válidas*, poné `https://propdesk-nacho.netlify.app/auth/facebook/callback`.
4. Para WhatsApp, el webhook es `https://propdesk-nacho.netlify.app/webhooks/whatsapp`, con el token de verificación que Render generó en `WHATSAPP_VERIFY_TOKEN`. Lo ves en Render, en **Environment**.

Todas las direcciones van con la dirección de **Netlify**, nunca con la de Render. Los detalles de App Review están en `LANZAMIENTO.md`, paso 6.

## Paso 7. Configurá el email

Para empezar sirve Brevo (tiene plan gratis), o Gmail con una "contraseña de aplicación".

```
SMTP_URL=smtps://USUARIO:CLAVE@SERVIDOR:465
MAIL_FROM=PropDesk <hola@tudominio.com>
```

Cuando cambies variables en Render, el servicio se reinicia solo.

## Paso 8. Probalo

1. Abrí `https://propdesk-nacho.netlify.app`, tocá **Creá una gratis** y confirmá el email.
2. Conectá Facebook, cargá una propiedad con fotos y publicala.

Si usás un dominio propio:
1. Agregalo en Netlify, en **Domain management**.
2. Cambiá `BASE_URL` en Render.
3. Cambiá las direcciones en Meta y en Google.

## Bueno saber

- **El plan gratis de Render se duerme** después de 15 minutos sin visitas, y tarda alrededor de un minuto en despertar. Mientras tanto PropDesk muestra "Conectando con PropDesk…" y reintenta solo. Para uso diario con clientes conviene el plan pago más chico de Render, que no se duerme.
- **Netlify corta los pedidos que tardan más de 26 segundos.** En PropDesk solo podría pasar al publicar muchas fotos juntas con el servidor recién despierto. Si pasa, volvé a intentarlo.
- **Backups:** Neon guarda un historial para restaurar la base a un momento anterior. Igual, exportá un backup cada tanto con `pg_dump` y la connection string.
- **Actualizaciones:** cuando subas cambios a GitHub, Netlify y Render se actualizan solos.

## Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| "No se pudo conectar con PropDesk" después de 2 minutos | `BACKEND_URL` está mal en Netlify, o el servicio de Render no está *Live* (mirá sus logs) |
| El deploy de Netlify falla con "Falta la variable…" | Falta `BACKEND_URL` o `NETLIFY_PROXY_SECRET` en Netlify |
| "Acceso directo no permitido" al usar PropDesk desde Netlify | `NETLIFY_PROXY_SECRET` no es igual en los dos lados, o en Netlify falta el scope *Runtime*. Corregilo y volvé a publicar en Netlify (**Deploys → Trigger deploy**) |
| "URL bloqueada" al entrar con Facebook | La URI de redirección de Meta no es exactamente `https://TU-SITIO.netlify.app/auth/facebook/callback` |
| Los enlaces de los emails llevan a otra dirección | `BASE_URL` en Render no es la dirección de Netlify |
