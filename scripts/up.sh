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
docker compose build migrate
docker compose up -d --wait
