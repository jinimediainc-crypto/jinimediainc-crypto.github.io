#!/usr/bin/env bash
# Runs the migration + RLS tests on a throw-away local PostgreSQL database.
# Usage: PGUSER=postgres ./supabase/tests/run.sh   (needs psql and a local server)
set -euo pipefail
cd "$(dirname "$0")/.."
DB="studio_desk_rls_test_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/00_local_supabase_shim.sql
for f in migrations/*.sql; do psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"; done
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/rls_test.sql
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/docs_test.sql
