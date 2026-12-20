#!/bin/sh
set -eu
export DATABASE_URL="postgresql://$(node -e 'process.stdout.write(encodeURIComponent(process.env.POSTGRES_USER))'):$(node -e 'process.stdout.write(encodeURIComponent(process.env.POSTGRES_PASSWORD))')@${POSTGRES_HOST}:${POSTGRES_PORT}/${POSTGRES_DB}?schema=public"

case "${1:-start}" in
  resolve)
    npx --no-install prisma migrate resolve --rolled-back 20261219182000_phase2_owner_channels
    npx --no-install prisma migrate deploy
    ;;
  migrate)
    npx --no-install prisma migrate deploy
    ;;
  start)
    npx --no-install prisma migrate deploy
    exec node dist/main.js
    ;;
esac
