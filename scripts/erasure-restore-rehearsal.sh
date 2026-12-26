#!/usr/bin/env bash
# Rehearses runbook §6.3's restore with an erasure in between (#320): a rider
# is erased AFTER the dump was taken, the dump is restored (the rider is back),
# and the re-apply runner erases them again from the exported file.
#
# Local only, against the dev compose Postgres, in its own database
# `taxi_erasure_rehearsal` — never `taxi`, never the test database the gate
# drops. Do not run it while a gate runs: both use the one Postgres.
#
# Build first, from the repo root:
#   pnpm --filter @taxi/shared build && pnpm --filter @taxi/db build && pnpm --filter @taxi/api build
# Then:
#   docker compose up -d --wait db
#   scripts/erasure-restore-rehearsal.sh
#
# Each step prints PASS; any failure exits non-zero.
set -euo pipefail

cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-taxi}"
DB=taxi_erasure_rehearsal
URL="postgres://taxi:taxi@localhost:5432/${DB}"
DUMP="$(mktemp -t erasure-rehearsal-dump.XXXXXX)"
CSV="$(mktemp -t erasure-rehearsal-csv.XXXXXX)"
RIDER=7d0c5d1e-3a51-4c3e-9a0e-320000000001
PHONE='+37145099001'

psql_admin() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -qAt -U taxi -d postgres "$@"; }
psql_db() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -qAt -U taxi -d "$DB" "$@"; }
recreate() {
  psql_admin -c "DROP DATABASE IF EXISTS ${DB}" -c "CREATE DATABASE ${DB}"
}
reapply() { DATABASE_URL="$URL" node services/api/dist/features/privacy/reapply-erasures.js; }
fail() { echo "FAIL: $*" >&2; exit 1; }
cleanup() { rm -f "$DUMP" "$CSV"; }
trap cleanup EXIT

[ -f services/api/dist/features/privacy/reapply-erasures.js ] || fail "build the api first (see header)"
[ -f db/dist/migrate-run.js ] || fail "build @taxi/db first (see header)"

# 1. A fresh database at the current migrations.
recreate
DATABASE_URL="$URL" node db/dist/migrate-run.js >/dev/null
echo "PASS 1 migrated ${DB}"

# 2. A rider with every field an erasure clears.
psql_db <<SQL
INSERT INTO users (id, phone, role, display_name, email, push_token)
  VALUES ('${RIDER}', '${PHONE}', 'rider', 'Rehearsal Rider', 'rider@example.invalid', 'ExponentPushToken[rehearsal]');
INSERT INTO customers (user_id, label, notes) VALUES ('${RIDER}', 'Rehearsal label', 'Rehearsal note');
INSERT INTO saved_places (customer_id, kind, address, lat, lng)
  SELECT id, 'pickup', 'Brīvības iela 1, Rīga', 56.95, 24.11 FROM customers WHERE user_id = '${RIDER}';
SQL
echo "PASS 2 rider inserted"

# 3. The nightly dump, taken before the erasure.
docker compose exec -T db pg_dump -U taxi -d "$DB" -Fc > "$DUMP"
[ -s "$DUMP" ] || fail "empty dump"
echo "PASS 3 dumped ($(wc -c < "$DUMP" | tr -d ' ') bytes)"

# 4. The erasure, after the dump (through the runner: same eraseRider as the endpoint).
echo "${RIDER},$(date -u +%Y-%m-%dT%H:%M:%SZ),t" | reapply
[ "$(psql_db -c "SELECT count(*) FROM erasure_requests WHERE user_id = '${RIDER}'")" = 1 ] || fail "no erasure row"
echo "PASS 4 rider erased"

# 5. Runbook §6.3's export, before the database is dropped.
psql_db -c "\copy (select user_id, erased_at, addresses_erased from erasure_requests) to stdout with (format csv)" > "$CSV"
[ "$(wc -l < "$CSV" | tr -d ' ')" = 1 ] || fail "export should hold one row"
echo "PASS 5 exported erasure_requests"

# 6. The restore brings the rider back: this is the gap the runner closes.
recreate
docker compose exec -T db pg_restore -U taxi -d "$DB" --no-owner < "$DUMP"
[ "$(psql_db -c "SELECT phone FROM users WHERE id = '${RIDER}'")" = "$PHONE" ] || fail "restore did not bring the phone back"
echo "PASS 6 restored; rider's phone is back"

# 7. migrate-run, then the runner from the exported file.
DATABASE_URL="$URL" node db/dist/migrate-run.js >/dev/null
reapply < "$CSV"
row="$(psql_db -F '|' -c "SELECT phone ~ '^\+[1-9][0-9]{6,14}\$', display_name IS NULL, email IS NULL, push_token IS NULL FROM users WHERE id = '${RIDER}'")"
[ "$row" = "f|t|t|t" ] || fail "rider not erased after re-apply: ${row}"
[ "$(psql_db -c "SELECT count(*) FROM saved_places sp JOIN customers c ON c.id = sp.customer_id WHERE c.user_id = '${RIDER}'")" = 0 ] || fail "saved places remain"
[ "$(psql_db -c "SELECT count(*) FROM erasure_requests WHERE user_id = '${RIDER}'")" = 1 ] || fail "erasure row missing after re-apply"
echo "PASS 7 re-applied: phone is no phone, name/email/push token null, 0 saved places, 1 erasure row"

# 8. Leave nothing behind.
psql_admin -c "DROP DATABASE ${DB}"
echo "PASS 8 dropped ${DB}"
