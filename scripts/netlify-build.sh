#!/bin/sh
# Compilación en Netlify: copia solo las pantallas a dist/ (nunca server/) y apunta el proxy al servidor.
set -eu
# Servidor de producción en Render, fijo: no depende de la variable BACKEND_URL de Netlify.
BACKEND_URL="https://propdesk-api-0z6d.onrender.com"
URL=$(printf '%s' "$BACKEND_URL" | sed 's:/*$::')
case "$URL" in https://*) ;; *) echo "BACKEND_URL debe empezar con https://" >&2; exit 1 ;; esac
case "$URL" in *'|'*|*' '*) echo "BACKEND_URL tiene caracteres inválidos" >&2; exit 1 ;; esac
case "$NETLIFY_PROXY_SECRET" in *[!A-Za-z0-9+/=_-]*) echo "NETLIFY_PROXY_SECRET tiene caracteres inválidos (usá openssl rand -hex 32)" >&2; exit 1 ;; esac
sed -i "s|BACKEND_URL_PLACEHOLDER|$URL|g; s|NETLIFY_PROXY_SECRET_PLACEHOLDER|$NETLIFY_PROXY_SECRET|g" netlify.toml
# Huella del secreto (no el secreto): tiene que coincidir con la que muestra el log de Render al arrancar.
echo "PropDesk: huella de NETLIFY_PROXY_SECRET = $(printf '%s' "$NETLIFY_PROXY_SECRET" | sha256sum | cut -c1-8)"
rm -rf dist && mkdir -p dist
cp index.html dist/ && cp -R css js dist/
echo "PropDesk: pantallas en dist/, API reenviada a $URL"
