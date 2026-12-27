import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const originalUrl = process.env.TEST_ADMIN_DATABASE_URL || process.env.DATABASE_URL;
if (!originalUrl) throw new Error("Set a local TEST_ADMIN_DATABASE_URL or DATABASE_URL with permission to create a temporary database.");
let adminUrl; try { adminUrl = new URL(originalUrl); } catch { throw new Error("Invalid test administrator database URL."); }
if (!["postgres:", "postgresql:"].includes(adminUrl.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(adminUrl.hostname)) throw new Error("The test runner requires a local PostgreSQL instance, not a remote production database.");
process.env.DATABASE_URL = originalUrl;
const { db, pool } = await import("../src/db/index.ts");
const instance = randomUUID().replaceAll("-", "");
const database = `logpulse_test_${instance}`;
const password = randomBytes(24).toString("hex");
const databasePassword = randomBytes(24).toString("hex");
const databaseRole = `logpulse_test_role_${instance}`;
const url = new URL(adminUrl); url.pathname = "/" + database; url.username = databaseRole; url.password = databasePassword;
for (const key of ["database", "dbname", "user", "password"]) url.searchParams.delete(key);
const environment = {};
for (const key of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "USER", "LOGNAME", "SYSTEMROOT", "WINDIR", "PATHEXT", "CHROMIUM_PATH"]) if (process.env[key]) environment[key] = process.env[key];
Object.assign(environment, { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: url.toString(), DASHBOARD_USER: "audit-owner", DASHBOARD_PASSWORD: password, TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", NODE_TLS_REJECT_UNAUTHORIZED: "1", LOGPULSE_TEST_MODE: "isolated", LOGPULSE_TEST_INSTANCE: instance, PYTHONDONTWRITEBYTECODE: "1" });
const servers = [], results = [];
let active = null, created = false, roleCreated = false, interrupted = false, failure = null;
function safe(text) { return String(text).replaceAll(password, "[REDACTED]").replaceAll(databasePassword, "[REDACTED]").replaceAll(url.toString(), "[TEST_DATABASE]").replaceAll(originalUrl, "[DATABASE]"); }
function signalGroup(child, signal) { if (!child?.pid) return; try { process.kill(process.platform === "win32" ? child.pid : -child.pid, signal); } catch { /* Already stopped. */ } }
async function stop(child) {
  if (!child) return;
  const exited = child.exitCode !== null || child.signalCode !== null;
  if (!exited) {
    const done = once(child, "exit").catch(() => undefined);
    signalGroup(child, "SIGTERM");
    const timeout = new Promise(resolveDone => { const timer = setTimeout(() => { signalGroup(child, "SIGKILL"); resolveDone(); }, 5000); timer.unref(); });
    await Promise.race([done, timeout]);
  }
  signalGroup(child, "SIGKILL");
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { interrupted = true; if (active) signalGroup(active, "SIGTERM"); });
async function run(name, executable, args, timeout = 180000) {
  if (interrupted) throw new Error("Tests interrupted");
  console.log(`\n[TEST] ${name}`);
  const child = spawn(executable, args, { cwd: root, env: environment, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  active = child;
  let tail = "", pending = "";
  const output = chunk => {
    pending += chunk.toString();
    let newline;
    while ((newline = pending.indexOf("\n")) >= 0) {
      const text = safe(pending.slice(0, newline + 1)); pending = pending.slice(newline + 1);
      process.stdout.write(text); tail = (tail + text).slice(-12000);
    }
  };
  child.stdout.on("data", output); child.stderr.on("data", output);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; signalGroup(child, "SIGTERM"); setTimeout(() => signalGroup(child, "SIGKILL"), 3000).unref(); }, timeout);
  try {
    const [code] = await once(child, "exit");
    if (code !== 0 || timedOut) throw new Error(`${name} failed${timedOut ? " (timeout)" : ""}. Review the test output above.`);
    results.push({ name, status: "passed" });
  } catch (error) { results.push({ name, status: "failed", diagnostic: tail }); throw error; }
  finally { if (pending) { const text = safe(pending); process.stdout.write(text); tail = (tail + text).slice(-12000); } clearTimeout(timer); active = null; await stop(child); }
}
async function freePort() {
  const socket = net.createServer(); socket.listen(0, "127.0.0.1"); await once(socket, "listening"); const address = socket.address(); const port = address.port; await new Promise(resolveDone => socket.close(resolveDone)); return port;
}
async function startServer(configured) {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: root, env: { ...environment, ...(configured ? {} : { DASHBOARD_PASSWORD: "" }) }, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  servers.push(child); let tail = "";
  const capture = chunk => { tail = (tail + safe(chunk.toString())).slice(-10000); }; child.stdout.on("data", capture); child.stderr.on("data", capture);
  const start = Date.now();
  while (Date.now() - start < 90000 && !interrupted) {
    if (child.exitCode !== null) throw new Error("Isolated test server exited: " + tail);
    try { const response = await fetch(base + "/api/health", { signal: AbortSignal.timeout(1500) }); const body = await response.json(); if (response.ok && body.testInstance === instance) return base; } catch { /* Wait for startup. */ }
    await new Promise(resolveDone => setTimeout(resolveDone, 350));
  }
  throw new Error("Isolated server healthcheck failed: " + tail);
}
try {
  const role = await db.execute(sql`select format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', ${databaseRole}::text, ${databasePassword}::text) as statement`);
  await db.execute(sql.raw(String(role.rows[0].statement))); roleCreated = true;
  await db.execute(sql.raw(`CREATE DATABASE "${database}" OWNER "${databaseRole}"`)); created = true;
  const probe = `import {db,pool} from './src/db/index.ts';import {sql} from 'drizzle-orm';const result=await db.execute(sql\`select current_database() as name\`);if(result.rows[0].name!==process.env.EXPECTED_TEST_DATABASE)throw new Error('Refusing migrations: unexpected database');await pool.end();console.log('Database isolation confirmed');`;
  environment.EXPECTED_TEST_DATABASE = database;
  await run("database isolation", process.execPath, ["--input-type=module", "-e", probe], 30000);
  await run("Drizzle fresh migration", process.execPath, ["node_modules/drizzle-kit/bin.cjs", "migrate", "--config=drizzle.config.ts"], 60000);
  await run("Drizzle repeat migration", process.execPath, ["node_modules/drizzle-kit/bin.cjs", "migrate", "--config=drizzle.config.ts"], 60000);
  environment.TEST_BASE_URL = await startServer(true);
  environment.UNCONFIGURED_TEST_BASE_URL = await startServer(false);
  console.log("Two isolated loopback servers are ready. Production database records and Telegram credentials are not used.");
  await run("collector policy", "python3", ["tests/collector-policy.py"]);
  await run("agent security", "python3", ["tests/agent-security.py"]);
  await run("agent regressions", "python3", ["tests/regression.py"]);
  await run("API security", process.execPath, ["tests/security.mjs"]);
  await run("documentation", process.execPath, ["--experimental-strip-types", "tests/docs.mjs"]);
  await run("deployment", process.execPath, ["tests/deployment.mjs"]);
  await run("Wazuh integration", process.execPath, ["tests/wazuh.mjs"]);
  await run("application smoke", process.execPath, ["tests/smoke.mjs"]);
  const verify = `import {db,pool} from './src/db/index.ts';import {servers,logEvents,alerts} from './src/db/schema.ts';import {count,sql} from 'drizzle-orm';for(const table of [servers,logEvents,alerts]){const [r]=await db.select({n:count()}).from(table);if(r.n!==0)throw new Error('A test left business records behind');}const h=await db.execute(sql\`select count(*)::int as n from drizzle.__drizzle_migrations\`);if(h.rows[0].n!==2)throw new Error('Unexpected migration history');await pool.end();console.log('No test servers, logs or alerts left; both migrations recorded once');`;
  await run("test record cleanup", process.execPath, ["--input-type=module", "-e", verify], 30000);
} catch (error) {
  failure = error;
  console.error("Isolated audit failed: " + (error instanceof Error ? error.name : "UnknownError") + ". Sensitive exception parameters are withheld.");
} finally {
  if (active) await stop(active);
  for (const child of servers.reverse()) await stop(child);
  let databaseDropped = !created, roleDropped = !roleCreated;
  try { if (created) await db.execute(sql.raw(`DROP DATABASE "${database}" WITH (FORCE)`)); databaseDropped = true; } catch (error) { failure ||= error; console.error("Temporary database cleanup failed; inspect the private local report."); }
  try { if (roleCreated) await db.execute(sql.raw(`DROP ROLE "${databaseRole}"`)); roleDropped = true; } catch (error) { failure ||= error; console.error("Temporary role cleanup failed; inspect the private local report."); }
  await pool.end();
  await mkdir(".artifacts", { recursive: true, mode: 0o700 });
  await writeFile(".artifacts/audit-tests.json", JSON.stringify({ date: new Date().toISOString(), isolated: true, temporaryDatabaseDropped: databaseDropped, temporaryRoleDropped: roleDropped, ...(!databaseDropped ? { cleanupDatabase: database } : {}), ...(!roleDropped ? { cleanupRole: databaseRole } : {}), results }, null, 2), { mode: 0o600 });
  console.log(databaseDropped && roleDropped ? "Owned test processes, database and role cleaned up." : "Cleanup requires attention; release is blocked.");
}
if (failure) process.exitCode = 1;
else console.log("ALL ISOLATED AUDIT TESTS PASSED");
