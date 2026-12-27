import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { isolatedTestTarget } from "./test-context.mjs";
import { adminCredentials, validBasicAuthorization, collectorBearer } from "../src/lib/auth.ts";
import { redact } from "../src/lib/redaction.ts";
import { csvCell } from "../src/lib/client.ts";

const credentials = { username: "fixture-owner", password: "fixture-" + randomBytes(16).toString("hex") };
const basic = "Basic " + Buffer.from(`${credentials.username}:${credentials.password}`).toString("base64");
assert.equal(adminCredentials({}), null);
assert.equal(adminCredentials({ DASHBOARD_PASSWORD: "short" }), null);
assert.equal(adminCredentials({ DASHBOARD_PASSWORD: "REPLACE_WITH_A_LONG_PASSWORD" }), null);
assert.equal(validBasicAuthorization(basic, credentials), true);
assert.equal(validBasicAuthorization(basic + "!", credentials), false);
assert.equal(validBasicAuthorization("Basic " + Buffer.from([255, 254]).toString("base64"), credentials), false);
assert.equal(validBasicAuthorization(basic, null), false);
const tokenFixture = randomBytes(32).toString("hex");
assert.equal(collectorBearer(tokenFixture), null);
assert.equal(collectorBearer("Bearer " + tokenFixture), tokenFixture);
assert.equal(collectorBearer("Basic " + tokenFixture), null);
assert.equal(collectorBearer("Bearer " + tokenFixture + ", other"), null);
for (const sample of ["password=fixture-value", '{"password":"fixture-value","nested":{"api_key":"fixture-value"}}', '{"Authorization":"Bearer fixture-value","cookie":"fixture-value"}', "refresh_token='fixture-value'", "url=https://owner:fixture-value@example.invalid/path"]) {
  const result = redact(sample); assert.equal(result.includes("fixture-value"), false); assert.ok(result.includes("[REDACTED]"));
}
assert.equal(JSON.parse(redact('{"safe":1,"token":"fixture-value"}')).safe, 1);
for (const sample of ["=1+1", "\t=1+1", "  +1", "\r@command", "\n-1"]) assert.ok(csvCell(sample).startsWith('"\''));
console.log("PASS: strict Basic/Bearer parsing, fail-closed credentials, quoted/nested JSON masking and CSV formula escaping");

const { base, instance } = await isolatedTestTarget();
const authorization = "Basic " + Buffer.from(`${process.env.DASHBOARD_USER || "admin"}:${process.env.DASHBOARD_PASSWORD}`).toString("base64");
const adminHeaders = { Authorization: authorization, "Content-Type": "application/json", "x-logpulse-client": "dashboard" };
async function request(path, method = "GET", body, headers = {}) {
  const response = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { response, data: await response.json().catch(() => null) };
}
const administrative = [
  ["GET", "/api/dashboard"], ["POST", "/api/servers"], ["DELETE", "/api/servers"], ["POST", "/api/rules"], ["PATCH", "/api/rules"], ["DELETE", "/api/rules"], ["PATCH", "/api/settings"], ["PATCH", "/api/alerts"], ["PATCH", "/api/collection"], ["POST", "/api/collection"], ["POST", "/api/telegram/test"],
];
for (const [method, path] of administrative) {
  for (const header of [undefined, "Basic " + Buffer.from("wrong:wrong").toString("base64")]) {
    const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json", "x-logpulse-client": "dashboard", ...(header ? { Authorization: header } : {}) }, ...(method === "GET" ? {} : { body: "{}" }) });
    assert.equal(response.status, 401, `Unprotected administrative endpoint: ${method} ${path}`);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
}
for (const [method, path] of [["POST", "/api/ingest"], ["POST", "/api/integrations/wazuh/ingest"], ["GET", "/api/collector/config"]]) {
  for (const header of ["", tokenFixture, "Bearer invalid", authorization]) {
    const response = await fetch(base + path, { method, headers: { Authorization: header, "Content-Type": "application/json" }, ...(method === "GET" ? {} : { body: "{}" }) });
    assert.equal(response.status, 401);
  }
}
for (const path of ["/.env", "/agent.py.bak", "/icon.svg/private", "/api/dashboard?demo=1"]) assert.equal((await fetch(base + path)).status, 401);
assert.equal((await request("/api/collection", "POST", {}, { Authorization: authorization, "Content-Type": "application/json" })).response.status, 403);
assert.equal((await request("/api/collection", "POST", {}, { ...adminHeaders, "Content-Type": "text/plain" })).response.status, 415);
const oversized = "Ж".repeat(600000);
assert.equal((await fetch(base + "/api/collection", { method: "POST", headers: adminHeaders, body: JSON.stringify({ oversized }) })).status, 413);
const bytes = Buffer.from(JSON.stringify({ oversized }));
const body = new ReadableStream({ start(controller) { for (let n = 0; n < bytes.length; n += 16384) controller.enqueue(bytes.subarray(n, n + 16384)); controller.close(); } });
const streamed = await fetch(base + "/api/collection", { method: "POST", headers: adminHeaders, body, duplex: "half" });
assert.equal(streamed.status, 413);
assert.equal((await fetch(base + "/api/collection", { method: "POST", headers: adminHeaders, body: Buffer.from([0xc3, 0x28]) })).status, 400);
const htmlResponse = await fetch(base + "/", { headers: { Authorization: authorization } });
assert.equal(htmlResponse.status, 200);
const csp = htmlResponse.headers.get("content-security-policy");
assert.ok(csp.includes("'strict-dynamic'"));
assert.equal(csp.split(";").find(part => part.includes("script-src ")).includes("unsafe-inline"), false);
assert.equal(csp.includes("unsafe-eval"), false);
const nonce = /'nonce-([^']+)'/.exec(csp)[1];
assert.ok((await htmlResponse.text()).includes(`nonce="${nonce}"`));
assert.equal(htmlResponse.headers.get("x-content-type-options"), "nosniff");
assert.equal(htmlResponse.headers.get("x-frame-options"), "DENY");
assert.equal(htmlResponse.headers.get("referrer-policy"), "no-referrer");
console.log("PASS: all administrative endpoints deny anonymous/wrong credentials; connector schemes, anti-CSRF header, streaming byte limit and CSP/security headers");

const created = [], rules = [];
try {
  const connection = await request("/api/servers", "POST", { name: "private-audit-" + instance, host: "192.0.2.20", kind: "logs" }, adminHeaders);
  assert.equal(connection.response.status, 201); created.push(connection.data.server.id);
  const missingBase = process.env.UNCONFIGURED_TEST_BASE_URL;
  assert.ok(missingBase, "The isolated runner must provide an unconfigured test server.");
  const health = await fetch(missingBase + "/api/health"); assert.equal((await health.json()).testInstance, instance);
  for (const [method, path] of administrative) {
    const response = await fetch(missingBase + path, { method, headers: adminHeaders, ...(method === "GET" ? {} : { body: "{}" }) });
    assert.equal(response.status, 503, `Unconfigured endpoint is not closed: ${path}`);
  }
  const setup = await fetch(missingBase + "/"); const setupHtml = await setup.text();
  assert.equal(setup.status, 200); assert.ok(setupHtml.includes("безопасный доступ")); assert.equal(setupHtml.includes("private-audit-" + instance), false);
  const baseline = (await request("/api/dashboard?demo=0", "GET", undefined, adminHeaders)).data.rules.length;
  const results = await Promise.all(Array.from({ length: 42 }, (_, index) => request("/api/rules", "POST", { name: `audit-limit-${index}`, pattern: "audit-never-match-" + instance, enabled: false }, adminHeaders)));
  for (const result of results) { if (result.response.status === 201) { rules.push(result.data.rule.id); assert.equal(result.data.rule.enabled, false); } else assert.equal(result.response.status, 400); }
  assert.equal(rules.length, Math.max(0, 40 - baseline));
  console.log("PASS: missing-password setup reveals no database data; atomic rule limit and explicit disabled rule creation");
} finally {
  for (const id of rules) await request("/api/rules", "DELETE", { id }, adminHeaders);
  for (const id of created) await request("/api/servers", "DELETE", { id }, adminHeaders);
}
console.log("ALL SECURITY TESTS PASSED");

// Keep last: exhausts the failed-login limit for one forwarded address.
{
  const headers = { authorization: "Basic " + Buffer.from("nobody:wrong-password-value").toString("base64"), "x-forwarded-for": "192.0.2.99" };
  const statuses = [];
  for (let i = 0; i < 31; i++) statuses.push((await fetch(process.env.TEST_BASE_URL + "/api/dashboard", { headers })).status);
  assert.equal(statuses[0], 401);
  assert.equal(statuses.at(-1), 429);
  console.log("PASS: failed-login rate limit");
}
