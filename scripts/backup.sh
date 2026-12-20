#!/bin/sh
# Backup diario de PropDesk: base de datos + fotos. Conserva los últimos 14 días.
# Programar con cron (ejemplo, todos los días a las 3:00):
#   0 3 * * * cd /ruta/a/propdesk && ./scripts/backup.sh >> backups/backup.log 2>&1
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
STAMP=$(date +%Y%m%d-%H%M)
docker compose exec -T db pg_dump -U propdesk -d propdesk -Fc > "backups/db-$STAMP.dump"
docker compose run --rm -T --no-deps --entrypoint sh app -c "tar -C /app/server/data -czf - uploads" > "backups/uploads-$STAMP.tar.gz"
find backups -name 'db-*.dump' -mtime +14 -delete
find backups -name 'uploads-*.tar.gz' -mtime +14 -delete
echo "Backup OK: $STAMP"
