#!/bin/sh
# Runs only when the official PostgreSQL image initializes a NEW data volume.
set +x
set -eu
: "${LOGPULSE_APP_PASSWORD:?LOGPULSE_APP_PASSWORD is required}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password LOGPULSE_APP_PASSWORD
CREATE ROLE logpulse LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
ALTER DATABASE logpulse OWNER TO logpulse;
REVOKE ALL ON DATABASE logpulse FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
