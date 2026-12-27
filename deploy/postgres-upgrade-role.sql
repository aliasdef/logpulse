-- MANUAL, one-time transition for an older volume whose logpulse role is still a superuser.
-- Take a backup first. Run as the existing privileged logpulse role, with ON_ERROR_STOP=1.
-- Do NOT run on a fresh volume: logpulse_admin already exists there.
-- Inside the updated db container, POSTGRES_PASSWORD is the NEW administrator password.
\getenv admin_password POSTGRES_PASSWORD
CREATE ROLE logpulse_admin LOGIN SUPERUSER PASSWORD :'admin_password';
ALTER ROLE logpulse NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
