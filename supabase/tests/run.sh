#!/usr/bin/env bash
# Runs the SQL migrations + behavioural tests against a throw-away local PostgreSQL (14+ with contrib). No Supabase needed.
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)
[ -z "${PGBIN:-}" ] && PGBIN=$(dirname "$(command -v postgres)")
D=$(mktemp -d); PORT=54329
if [ "$(id -u)" = 0 ]; then chown postgres "$D"; chmod 755 "$(dirname "$0")" 2>/dev/null || true; RUN() { su postgres -s /bin/bash -c "$1"; }; else RUN() { bash -c "$1"; }; fi
cleanup() { RUN "$PGBIN/pg_ctl -D $D/data -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$D"; }
trap cleanup EXIT
RUN "$PGBIN/initdb -D $D/data -U postgres -A trust >/dev/null && $PGBIN/pg_ctl -D $D/data -o '-p $PORT -k $D -c fsync=off' -l $D/log -w start >/dev/null"
PSQL="$PGBIN/psql -h $D -p $PORT -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
OUT=$(mktemp)
$PSQL -f tests/stub.sql -f migrations/0001_schema.sql -f migrations/0002_functions.sql -f migrations/0003_grants.sql -f migrations/0004_social.sql -f migrations/0005_messaging.sql -f migrations/0006_e2ee.sql -f migrations/0007_timer_modes.sql -f migrations/0008_friend_requests.sql -f migrations/0009_achievements_badges.sql -f migrations/0010_exams_sharing.sql -f migrations/0011_exam_hardening.sql -f migrations/0012_planner.sql -f migrations/0013_library.sql -f tests/db_test.sql -f tests/db_test_edge.sql >"$OUT" 2>&1 && STATUS=0 || STATUS=$?
grep -E "ok - |ASSERT|ERROR|FATAL" "$OUT" | sed 's/^psql:[^ ]* //' || true
echo "---- $(grep -c 'ok - ' "$OUT") checks passed, exit status $STATUS"
exit $STATUS
