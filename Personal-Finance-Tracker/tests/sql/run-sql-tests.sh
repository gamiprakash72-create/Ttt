#!/usr/bin/env bash
# Runs the schema + migration against a THROWAWAY real PostgreSQL 16 cluster (needs initdb/pg_ctl; run as root or postgres).
# Uses an auth stub, so it checks SQL, RLS policies, triggers and constraints - NOT a Supabase project.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."; BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1); D=/tmp/pft-pg-$$; PORT=54329
trap 'su postgres -c "$BIN/pg_ctl -D $D stop -m immediate" >/dev/null 2>&1 || true; rm -rf $D' EXIT
install -d -o postgres -g postgres $D
su postgres -c "$BIN/initdb -D $D -A trust >/dev/null && $BIN/pg_ctl -D $D -o '-p $PORT -k /tmp -c listen_addresses=' -w start >/dev/null"
P="psql -h /tmp -p $PORT -U postgres -q -v ON_ERROR_STOP=1"
run(){ su postgres -c "$P -d $1 -f $2" 2>&1 | grep -E "PASS|FAIL|ALL SQL|ERROR" || true; }
mk(){ su postgres -c "$P -c 'create database $1'"; su postgres -c "$P -d $1 -f $HERE/auth-stub.sql"; su postgres -c "$P -d $1 -c \"insert into auth.users(email) values ('owner@test'); insert into auth.users(email) values ('intruder@test');\""; }
echo "== A) fresh install with schema.sql"; mk fresh; su postgres -c "$P -d fresh -f $ROOT/supabase/schema.sql" ; run fresh $HERE/assertions.sql
echo "== B) upgrade from the 1.3.0 schema with migration 002 (then run twice: idempotent)"; mk upg
su postgres -c "$P -d upg -f $ROOT/../src/pft/supabase/schema.sql" 2>/dev/null || su postgres -c "$P -d upg -f $HERE/schema-1.3.0.sql"
su postgres -c "$P -d upg -f $ROOT/supabase/migrations/002_132_notes_and_stale_guard.sql"; su postgres -c "$P -d upg -f $ROOT/supabase/migrations/002_132_notes_and_stale_guard.sql"; run upg $HERE/assertions.sql
echo "== C) upgrade of a 1.3.5 database that ran the mobile login (owner-only schema + 003 + 004) with migration 005 (run twice: idempotent)"; mk mob
su postgres -c "$P -d mob -f $HERE/legacy/schema-1.3.5-owner-only.sql"
su postgres -c "$P -d mob -f $HERE/legacy/003_mobile_login.sql" 2>&1 | grep -E "ERROR" || true
su postgres -c "$P -d mob -f $HERE/legacy/004_mobile_email_login.sql" 2>&1 | grep -E "ERROR" || true
su postgres -c "$P -d mob -f $ROOT/supabase/migrations/005_email_password_auth.sql" 2>&1 | grep -E "ERROR" || true
su postgres -c "$P -d mob -f $ROOT/supabase/migrations/005_email_password_auth.sql" 2>&1 | grep -E "ERROR" || true
run mob $HERE/assertions.sql
su postgres -c "$P -d mob -f $HERE/assertions-005.sql" 2>&1 | grep -E "PASS|FAIL|ALL 005|ERROR" || true
echo "== D) upgrade of an OWNER-ONLY 1.3.5 database (never ran 003/004) with migration 005"; mk own
su postgres -c "$P -d own -f $HERE/legacy/schema-1.3.5-owner-only.sql"
su postgres -c "$P -d own -f $ROOT/supabase/migrations/005_email_password_auth.sql" 2>&1 | grep -E "ERROR" || true
su postgres -c "$P -d own -f $HERE/assertions-005.sql" 2>&1 | grep -E "PASS|FAIL|ALL 005|ERROR" || true
echo "== E) clean install (schema.sql) then 005 is a harmless no-op, per-user assertions still hold"; mk cln
su postgres -c "$P -d cln -f $ROOT/supabase/schema.sql"; su postgres -c "$P -d cln -f $ROOT/supabase/migrations/005_email_password_auth.sql" 2>&1 | grep -E "ERROR" || true
su postgres -c "$P -d cln -f $HERE/assertions-005.sql" 2>&1 | grep -E "PASS|FAIL|ALL 005|ERROR" || true
