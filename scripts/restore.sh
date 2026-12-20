#!/bin/sh
# Restaura un backup de la base:  ./scripts/restore.sh backups/db-AAAAMMDD-HHMM.dump
set -eu
[ -f "${1:-}" ] || { echo "Uso: $0 backups/db-XXXX.dump"; exit 1; }
cd "$(dirname "$0")/.."
docker compose exec -T db pg_restore -U propdesk -d propdesk --clean --if-exists < "$1"
echo "Restauración completa."
