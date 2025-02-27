#!/bin/sh
set -eu
umask 077

export RATE="${RATE:-200}" STABLE_SECONDS="${STABLE_SECONDS:-60}" WARM_SECONDS=15
case "$RATE/$STABLE_SECONDS" in
  200/60|200/180|210/180) ;;
  *) echo 'Use 200/s for 60 s or 200 or 210/s for 180 s' >&2; exit 1 ;;
esac
case "$(k6 version)" in
  "k6 v0.55.0 "*) ;;
  *) echo 'Expected k6 v0.55.0' >&2; exit 1 ;;
esac

fixtures=.env.load-fixtures
test ! -e "$fixtures" && test ! -L "$fixtures" || { echo 'Existing load fixtures' >&2; exit 1; }
node -e "const s = require('node:net').createServer(); s.listen(3000, '127.0.0.1', () => s.close())"

RUN_ID=$(openssl rand -hex 12)
export RUN_ID COMPOSE_PROJECT_NAME="dobraload-$RUN_ID" COMPOSE_DISABLE_ENV_FILE=1
for key in POSTGRES_PASSWORD MIGRATION_PASSWORD APP_PASSWORD JWT_SECRET RABBITMQ_PASSWORD WEBHOOK_KEY; do
  value=$(openssl rand -hex 32)
  export "$key=$value"
done
results=".env.load-$RUN_ID"
mkdir "$results"
echo "Results in $results"
cat > "$results/compose.yaml" <<'YAML'
services:
  migrate:
    image: dobra:load
    pull_policy: never
  api:
    image: dobra:load
YAML
export COMPOSE_FILE="compose.yaml:$results/compose.yaml"
owner=
cleanup() {
  if [ -n "$owner" ] && [ "$(stat -c '%d:%i' "$fixtures" 2>/dev/null || true)" = "$owner" ]; then
    rm -- "$fixtures"
  fi
  docker compose down
}
trap cleanup EXIT
docker compose build migrate
docker compose up -d --no-build --wait
curl -fsS http://127.0.0.1:3000/ready
node --experimental-strip-types load/prepare.ts
owner=$(stat -c '%d:%i' "$fixtures")
./load/verify.sh > "$results/before.json"
code=0
k6 run --no-usage-report --compatibility-mode=experimental_enhanced \
  --out "json=$results/points.ndjson" load/payments.ts || code=$?
./load/verify.sh > "$results/after.json"
report=0
node --experimental-strip-types load/report.ts "$results/points.ndjson" \
  --check "$results/before.json" "$results/after.json" || report=$?
if [ "$code" -ne 0 ]; then exit "$code"; fi
exit "$report"
