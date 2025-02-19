#!/bin/sh
set -eu
if [ ! -e .env ]; then
  (
    umask 077
    set -C
    for key in POSTGRES_PASSWORD MIGRATION_PASSWORD APP_PASSWORD; do
      secret=$(openssl rand -hex 32)
      printf '%s=%s\n' "$key" "$secret"
    done > .env
  )
fi
chmod 600 .env
if ! grep -q "^JWT_SECRET=" .env; then
  secret=$(openssl rand -hex 32)
  printf "JWT_SECRET=%s\n" "$secret" >> .env
fi
if ! grep -q "^RABBITMQ_PASSWORD=" .env; then
  secret=$(openssl rand -hex 32)
  printf "RABBITMQ_PASSWORD=%s\n" "$secret" >> .env
fi
if ! grep -q "^WEBHOOK_KEY=" .env; then
  secret=$(openssl rand -hex 32)
  printf "WEBHOOK_KEY=%s\n" "$secret" >> .env
fi
docker compose build migrate
docker compose up -d --wait
