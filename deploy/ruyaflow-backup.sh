#!/usr/bin/env bash
# Nightly RuyaFlow backup: database dump + uploads, kept 14 days. Log: ~/backups/backup.log
set -euo pipefail
umask 077
DIR="$HOME/backups"
STAMP=$(date -u +%F-%H%M)
DATABASE_URL=$(grep -m1 '^DATABASE_URL=' /var/www/ruyaflow/.env.production.local | cut -d= -f2- | tr -d '"')
STORAGE_DIR=$(grep -m1 '^STORAGE_DIR=' /var/www/ruyaflow/.env.production.local | cut -d= -f2- | sed 's/ *#.*//' | tr -d '"' || true)

pg_dump -Fc "$DATABASE_URL" > "$DIR/ruyaflow-$STAMP.dump.part"
pg_restore --list "$DIR/ruyaflow-$STAMP.dump.part" > /dev/null   # fails on a corrupt dump
mv "$DIR/ruyaflow-$STAMP.dump.part" "$DIR/ruyaflow-$STAMP.dump"

if [ -n "${STORAGE_DIR:-}" ] && [ -d "$STORAGE_DIR" ]; then
  tar -czf "$DIR/uploads-$STAMP.tar.gz" -C "$STORAGE_DIR" .
fi

find "$DIR" -maxdepth 1 \( -name 'ruyaflow-*.dump' -o -name 'uploads-*.tar.gz' -o -name '*.part' \) -mtime +14 -delete
echo "$(date -u +%FT%TZ) ok $(du -h "$DIR/ruyaflow-$STAMP.dump" | cut -f1)"
