import "dotenv/config";
import { isolatedTestTarget } from "./test-context.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultCollectionPolicy, decideCollection, validateCollectionPolicy } from "../src/lib/collection.ts";

const { base } = await isolatedTestTarget();
const headers = { "Content-Type": "application/json", "x-logpulse-client": "dashboard" };
if (process.env.DASHBOARD_PASSWORD) headers.Authorization = "Basic " + Buffer.from(`${process.env.DASHBOARD_USER || "admin"}:${process.env.DASHBOARD_PASSWORD}`).toString("base64");
async function call(path, method = "GET", body, extra = {}) { const response = await fetch(base + path, { method, headers: { ...headers, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: response.status, data: await response.json() }; }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) { const started = Date.now(); while (Date.now() - started < 25000) { if (await check()) return; await wait(350); } throw new Error("Collector verification timed out"); }
const unique = randomUUID().slice(0, 8);
const makeAlert = (id, level = 12, ruleId = "100200", groups = ["authentication_failed"], agentId = "001", timestamp = new Date().toISOString()) => ({ id: `${unique}.${id}`, timestamp, rule: { id: ruleId, level, description: "Failed password — test finding", groups, mitre: { id: ["T1110"] } }, agent: { id: agentId, name: `node-${agentId}`, ip: "192.0.2.20" }, manager: { name: "test-manager" }, decoder: { name: "sshd" }, location: "/var/log/auth.log", full_log: "Failed password token=private-test-value", data: { secret: "DO_NOT_PERSIST_ARBITRARY_DATA" } });
const original = await call("/api/dashboard?demo=0");
assert.equal(original.status, 200);
const settings = original.data.settings;
const created = [];
let localRule, child, directory;
try {
  await call("/api/settings", "PATCH", { enabled: false });
  assert.equal((await call("/api/integrations/wazuh/ingest", "POST", { alerts: [] })).status, 401);
  for (const kind of ["logs", "wazuh"]) {
    const response = await call("/api/servers", "POST", { name: `${kind}-qa-${unique}`, host: "127.0.0.1", environment: "development", kind, ...(kind === "logs" ? { profile: "operations" } : {}) });
    assert.equal(response.status, 201); created.push(response.data);
  }
  const [raw, wazuh] = created;
  const auth = { Authorization: `Bearer ${wazuh.token}` };
  const rawAuth = { Authorization: `Bearer ${raw.token}` };
  const config = await call("/api/collector/config", "GET", undefined, auth);
  assert.equal(config.status, 200); assert.equal(config.data.server.kind, "wazuh"); assert.equal(config.data.policy.wazuh.minLevel, 7); assert.equal(config.data.policy.wazuh.notify, false);
  assert.equal((await call("/api/ingest", "POST", { events: [] }, auth)).status, 403);
  assert.equal((await call("/api/integrations/wazuh/ingest", "POST", { alerts: [] }, rawAuth)).status, 403);
  assert.equal((await call("/api/collection", "PATCH", { serverId: wazuh.server.id, policy: config.data.policy }, { "x-logpulse-client": "" })).status, 403);

  const rawResult = await call("/api/ingest", "POST", { events: [
    { message: "Accepted publickey", source: "sshd", level: "INFO" },
    { message: "Failed password", source: "sshd", level: "ERROR" },
    { message: "GET /health 200", source: "nginx", level: "INFO" },
    { message: "QA upstream timeout", source: "nginx", level: "ERROR" },
    { message: "QA slow query", source: "app", level: "WARN" },
  ] }, rawAuth);
  assert.equal(rawResult.data.accepted, 2); assert.equal(rawResult.data.filtered, 3);
  const spoof = await call("/api/ingest", "POST", { events: [{ message: "ordinary error", source: "app", level: "ERROR", origin: "wazuh", wazuh: { ruleId: "fake" } }] }, rawAuth);
  assert.equal(spoof.data.accepted, 1);
  const rawState = (await call(`/api/dashboard?demo=0&server=${raw.server.id}`)).data;
  assert.ok(rawState.logs.every(l => l.origin === "logs" && !l.wazuh));

  const rule = await call("/api/rules", "POST", { name: `No double detection ${unique}`, pattern: "Failed password", threshold: 1, windowMinutes: 5, cooldownMinutes: 15 });
  assert.equal(rule.status, 201); localRule = rule.data.rule.id;
  const first = await call("/api/integrations/wazuh/ingest", "POST", { alerts: [makeAlert("low", 3), makeAlert("warn", 7), makeAlert("high"), { event: { kind: "alert" } }, { ...makeAlert("missing"), id: undefined }] }, auth);
  assert.equal(first.status, 200); assert.equal(first.data.accepted, 2); assert.equal(first.data.filtered, 1); assert.equal(first.data.rejected, 2); assert.equal(first.data.alerts, 0);
  const repeat = await call("/api/integrations/wazuh/ingest", "POST", { alerts: [makeAlert("warn", 7), makeAlert("high")] }, auth);
  assert.equal(repeat.data.accepted, 0); assert.equal(repeat.data.duplicates, 2); assert.equal(repeat.data.alerts, 0);
  let state = (await call(`/api/dashboard?demo=0&server=${wazuh.server.id}&origin=wazuh`)).data;
  assert.equal(state.logTotal, 2); assert.ok(state.logs.every(l => l.origin === "wazuh" && l.wazuh.manager === "test-manager"));
  assert.equal(state.logs.find(l => l.wazuh.ruleLevel === 7).level, "WARN");
  assert.equal(state.logs.find(l => l.wazuh.ruleLevel === 12).level, "ERROR");
  assert.ok(state.logs[0].message.includes("[REDACTED]"));
  assert.equal(JSON.stringify(state.logs).includes("private-test-value"), false);
  assert.equal(JSON.stringify(state.logs).includes("DO_NOT_PERSIST_ARBITRARY_DATA"), false);
  assert.equal(state.rules.find(r => r.id === localRule).triggerCount, 0);
  assert.equal((await call(`/api/dashboard?demo=0&origin=wazuh&q=node-001`)).data.logTotal, 2);

  const policy = defaultCollectionPolicy("wazuh");
  Object.assign(policy.wazuh, { minLevel: 8, groups: ["authentication_failed"], excludedGroups: ["noise"], ruleIds: ["100200"], excludedRuleIds: ["100201"], agentIds: ["001"], notify: true, dashboardUrl: "https://wazuh.example.test" });
  assert.equal((await call("/api/collection", "PATCH", { serverId: wazuh.server.id, policy })).status, 200);
  assert.equal((await call("/api/collection", "PATCH", { serverId: wazuh.server.id, policy: { ...policy, wazuh: { ...policy.wazuh, dashboardUrl: "javascript:alert(1)" } } })).status, 400);
  assert.equal((await call("/api/collector/config", "GET", undefined, auth)).data.policy.wazuh.notify, true);
  const cases = [
    { kind: "wazuh", policy, sample: makeAlert("preview-pass") },
    { kind: "wazuh", policy, sample: makeAlert("preview-level", 7) },
    { kind: "wazuh", policy, sample: makeAlert("preview-exclude", 12, "100201") },
    { kind: "wazuh", policy, sample: makeAlert("preview-group", 12, "100200", ["syscheck"]) },
    { kind: "wazuh", policy, sample: makeAlert("preview-noise", 12, "100200", ["authentication_failed", "noise"]) },
    { kind: "wazuh", policy, sample: makeAlert("preview-agent", 12, "100200", ["authentication_failed"], "002") },
    { kind: "logs", policy: defaultCollectionPolicy("logs", true), sample: { timestamp: new Date().toISOString(), source: "nginx", level: "ERROR", message: "upstream timeout" } },
    { kind: "logs", policy: defaultCollectionPolicy("logs", true), sample: { timestamp: new Date().toISOString(), source: "sshd", level: "ERROR", message: "Failed password" } },
  ];
  const beforePreview = state.logTotal;
  const outcomes = [];
  for (const sample of cases) { const checked = await call("/api/collection", "POST", sample); assert.equal(checked.status, 200); outcomes.push(checked.data.decision.collect); }
  assert.deepEqual(outcomes, [true, false, false, false, false, false, true, false]);
  const python = JSON.parse(execFileSync("python3", ["tests/collector-policy.py"], { input: JSON.stringify(cases), encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }));
  assert.deepEqual(python, outcomes);
  assert.equal((await call(`/api/dashboard?demo=0&server=${wazuh.server.id}`)).data.logTotal, beforePreview);
  assert.throws(() => validateCollectionPolicy({ levels: [] }, "logs"), /уровень/);
  const excluded = defaultCollectionPolicy("logs"); excluded.includeText = ["timeout"]; excluded.excludeText = ["timeout"];
  assert.equal(decideCollection(excluded, "logs", { source: "app", level: "ERROR", message: "timeout", timestamp: new Date() }).collect, false);

  const old = await call("/api/integrations/wazuh/ingest", "POST", { alerts: [makeAlert("old", 12, "100200", ["authentication_failed"], "001", new Date(Date.now() - 3600000).toISOString())] }, auth);
  assert.equal(old.data.accepted, 1); assert.equal(old.data.alerts, 0);
  const active = await call("/api/integrations/wazuh/ingest", "POST", { alerts: [makeAlert("notify")] }, auth);
  assert.equal(active.data.accepted, 1); assert.equal(active.data.alerts, 1);
  const cooled = await call("/api/integrations/wazuh/ingest", "POST", { alerts: [makeAlert("cooldown")] }, auth);
  assert.equal(cooled.data.accepted, 1); assert.equal(cooled.data.alerts, 0);
  policy.wazuh.agentIds = [];
  await call("/api/collection", "PATCH", { serverId: wazuh.server.id, policy });
  const otherAgent = await call("/api/integrations/wazuh/ingest", "POST", { alerts: [makeAlert("other-agent", 12, "100200", ["authentication_failed"], "002")] }, auth);
  assert.equal(otherAgent.data.alerts, 1);
  state = (await call(`/api/dashboard?demo=0&server=${wazuh.server.id}`)).data;
  assert.equal(state.rules.find(r => r.id === localRule).triggerCount, 0);
  assert.ok(state.alerts.every(a => a.ruleId === null && a.origin === "wazuh" && a.status === "unconfigured"));
  policy.enabled = false;
  await call("/api/collection", "PATCH", { serverId: wazuh.server.id, policy });
  const paused = await call("/api/integrations/wazuh/ingest", "POST", { alerts: [makeAlert("paused")] }, auth);
  assert.equal(paused.data.accepted, 0); assert.equal(paused.data.filtered, 1);
  console.log("PASS: token scopes, raw operational profile, Wazuh metadata, redaction, deduplication, filters, Python/API parity, dry-run, freshness, per-agent cooldown and no double detection");

  await call("/api/collection", "PATCH", { serverId: wazuh.server.id, policy: defaultCollectionPolicy("wazuh") });
  const beforeAgent = (await call(`/api/dashboard?demo=0&server=${wazuh.server.id}`)).data.logTotal;
  directory = await mkdtemp(join(tmpdir(), "logpulse-wazuh-"));
  const file = join(directory, "alerts.json"), spool = join(directory, "spool.json");
  const source = [JSON.stringify(makeAlert("agent-1")), JSON.stringify(makeAlert("agent-low", 3)), "not-json"].join("\n") + "\n";
  await writeFile(file, source);
  child = spawn("python3", ["public/agent.py"], { env: { ...process.env, LOGPULSE_URL: base, LOGPULSE_TOKEN: wazuh.token, LOGPULSE_MODE: "wazuh", LOGPULSE_FILES: file, LOGPULSE_SPOOL: spool, LOGPULSE_FROM_START: "1", PYTHONDONTWRITEBYTECODE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  let errors = ""; child.stderr.on("data", chunk => { errors += chunk.toString(); });
  await until(async () => (await call(`/api/dashboard?demo=0&server=${wazuh.server.id}`)).data.logTotal === beforeAgent + 1);
  assert.equal(await readFile(file, "utf8"), source);
  state = (await call(`/api/dashboard?demo=0&server=${wazuh.server.id}`)).data;
  const manager = state.servers.find(s => s.id === wazuh.server.id);
  assert.equal(manager.collectorStats.filtered, 1); assert.equal(manager.collectorStats.invalid, 1); assert.ok(manager.policyFetchedAt);
  await rename(file, file + ".1");
  await writeFile(file, [makeAlert("agent-1"), makeAlert("agent-2")].map(a => JSON.stringify(a)).join("\n") + "\n");
  await until(async () => (await call(`/api/dashboard?demo=0&server=${wazuh.server.id}`)).data.logTotal === beforeAgent + 2);
  child.kill("SIGTERM"); await new Promise(resolve => child.once("exit", resolve)); child = null;
  const saved = JSON.parse(await readFile(spool, "utf8"));
  assert.equal(saved.queue.length, 0); assert.equal(saved.mode, "wazuh"); assert.equal(saved.server_id, wazuh.server.id); assert.equal(saved.rejections.length, 1);
  assert.equal(errors.includes("Delivery failed"), false);
  console.log("PASS: read-only Wazuh JSON collector, local policy, invalid-line isolation, rotation, replay deduplication and persisted state");
} finally {
  if (child) { child.kill("SIGTERM"); await new Promise(resolve => child.once("exit", resolve)); }
  if (directory) await rm(directory, { recursive: true, force: true });
  if (localRule) await call("/api/rules", "DELETE", { id: localRule });
  for (const connection of created) await call("/api/servers", "DELETE", { id: connection.server.id });
  await call("/api/settings", "PATCH", { enabled: settings.enabled });
}
console.log("ALL WAZUH AND COLLECTION TESTS PASSED");
