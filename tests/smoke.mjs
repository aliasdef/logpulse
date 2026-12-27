import "dotenv/config";
import { isolatedTestTarget } from "./test-context.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, rename, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { chromium, expect } from "@playwright/test";

const { base } = await isolatedTestTarget();
const headers = { "Content-Type": "application/json", "x-logpulse-client": "dashboard" };
if (process.env.DASHBOARD_PASSWORD) headers.Authorization = "Basic " + Buffer.from(`${process.env.DASHBOARD_USER || "admin"}:${process.env.DASHBOARD_PASSWORD}`).toString("base64");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(path, method = "GET", body, extra = {}) {
  const response = await fetch(base + path, { method, headers: { ...headers, ...extra }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  return { status: response.status, data };
}
async function until(check, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await check()) return; await wait(400); }
  throw new Error("Timed out waiting for the expected state");
}
await mkdir(".artifacts", { recursive: true });
const unique = randomUUID().slice(0, 8);
let serverId, ruleId, agent;
const originalResponse = await request("/api/dashboard?demo=0");
assert.equal(originalResponse.status, 200, JSON.stringify(originalResponse.data));
const original = originalResponse.data;
assert.equal((await request("/api/health")).data.ok, true);
assert.equal((await request("/api/ingest", "POST", { events: [] })).status, 401);
try {
  await request("/api/settings", "PATCH", { enabled: false });
  const created = await request("/api/servers", "POST", { name: `qa-${unique}`, host: "127.0.0.1", environment: "development" });
  assert.equal(created.status, 201);
  serverId = created.data.server.id;
  const token = created.data.token;
  assert.match(token, /^[a-f0-9]{64}$/);
  const rule = await request("/api/rules", "POST", { name: `QA ${unique}`, pattern: `TEST_${unique}`, threshold: 2, windowMinutes: 5, cooldownMinutes: 15 });
  assert.equal(rule.status, 201); ruleId = rule.data.rule.id;
  const entries = [
    { id: randomUUID(), message: `TEST_${unique} api_key=private-value`, source: "app", level: "ERROR" },
    { id: randomUUID(), message: `TEST_${unique} password=private-password`, source: "app", level: "ERROR" },
    { id: randomUUID(), message: JSON.stringify({ level: "warning", msg: "upstream response exceeded", service: "nginx" }) },
  ];
  const ingest = await request("/api/ingest", "POST", { events: entries }, { Authorization: `Bearer ${token}` });
  assert.equal(ingest.status, 200); assert.equal(ingest.data.accepted, 3); assert.equal(ingest.data.alerts, 1);
  const duplicate = await request("/api/ingest", "POST", { events: entries }, { Authorization: `Bearer ${token}` });
  assert.equal(duplicate.data.accepted, 0); assert.equal(duplicate.data.duplicates, 3); assert.equal(duplicate.data.alerts, 0);
  const state = (await request(`/api/dashboard?demo=0&server=${serverId}`)).data;
  assert.equal(state.stats.total, 3); assert.equal(state.stats.errors, 2); assert.equal(state.stats.warnings, 1);
  assert.equal(state.servers.find(s => s.id === serverId).online, true);
  assert.equal(state.alerts[0].status, "unconfigured");
  assert.equal(state.logs.some(l => l.message.includes("private-value")), false);
  assert.equal(state.logs.some(l => l.message.includes("[REDACTED]")), true);
  assert.equal(state.logs.some(l => l.source === "nginx" && l.level === "WARN"), true);
  assert.equal((await request(`/api/dashboard?demo=0&server=${serverId}&level=ERROR&q=REDACTED`)).data.logTotal, 2);
  assert.equal((await request(`/api/dashboard?demo=0&server=${serverId}&limit=1&page=2`)).data.logs.length, 1);
  await request("/api/alerts", "PATCH", { id: state.alerts[0].id });
  assert.equal((await request(`/api/dashboard?demo=0&server=${serverId}`)).data.alerts[0].acknowledged, true);
  await request("/api/rules", "PATCH", { id: ruleId, enabled: false });
  assert.equal((await request("/api/dashboard?demo=0")).data.rules.find(r => r.id === ruleId).enabled, false);
  assert.equal((await request("/api/settings", "PATCH", { chatId: "invalid chat id" })).status, 400);
  assert.equal((await request("/api/telegram/test", "POST")).status, 400);
  console.log("PASS: ingestion auth, parsing, redaction, deduplication, rules, cooldown, filters, pagination, alerts, Telegram validation");

  const logPath = `${process.cwd()}/.artifacts/qa-${unique}-auth.log`;
  const spoolPath = `${process.cwd()}/.artifacts/qa-${unique}-spool.json`;
  await writeFile(logPath, "sshd[123]: Accepted publickey for deploy from 192.0.2.10\n");
  agent = spawn("python3", ["public/agent.py"], { env: { ...process.env, LOGPULSE_URL: base, LOGPULSE_TOKEN: token, LOGPULSE_FILES: logPath, LOGPULSE_SPOOL: spoolPath, LOGPULSE_FROM_START: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  let agentErrors = ""; agent.stderr.on("data", chunk => { agentErrors += chunk.toString(); });
  await until(async () => (await request(`/api/dashboard?demo=0&server=${serverId}`)).data.stats.total === 4);
  await rename(logPath, logPath + ".1");
  await writeFile(logPath, "systemd: Started logpulse smoke test\n");
  await until(async () => (await request(`/api/dashboard?demo=0&server=${serverId}`)).data.stats.total === 5);
  agent.kill("SIGTERM"); await new Promise(resolve => agent.once("exit", resolve)); agent = null;
  assert.equal(JSON.parse(await readFile(spoolPath, "utf8")).queue.length, 0);
  assert.equal(agentErrors.includes("Delivery failed"), false);
  await Promise.all([rm(logPath), rm(logPath + ".1"), rm(spoolPath)]);
  console.log("PASS: Python agent delivery, file rotation, persisted spool and graceful shutdown");
} finally {
  if (agent) { agent.kill("SIGTERM"); await new Promise(resolve => agent.once("exit", resolve)); }
  if (ruleId) await request("/api/rules", "DELETE", { id: ruleId });
  if (serverId) await request("/api/servers", "DELETE", { id: serverId });
  await request("/api/settings", "PATCH", { enabled: original.settings.enabled });
}

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const contextOptions = process.env.DASHBOARD_PASSWORD ? { httpCredentials: { username: process.env.DASHBOARD_USER || "admin", password: process.env.DASHBOARD_PASSWORD } } : {};
const context = await browser.newContext({ ...contextOptions, viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole("heading", { name: "Обзор", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator(".logs-table tbody tr")).toHaveCount(6);
  await page.screenshot({ path: ".artifacts/desktop.png", fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
  await page.getByLabel("Фильтр по уровню").selectOption("ERROR");
  await expect(page.locator(".logs-table tbody .level-error")).toHaveCount(6);
  await page.locator(".logs-table tbody tr").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator(".raw-log")).not.toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Поиск по сообщениям").fill(`NOT_FOUND_${unique}`);
  await expect(page.getByRole("heading", { name: "Событий пока нет" })).toBeVisible();
  await page.getByRole("button", { name: "Сбросить фильтры", exact: true }).click();
  await expect(page.locator(".logs-table tbody tr")).toHaveCount(6);
  await page.getByRole("button", { name: "Приостановить поток" }).click();
  await expect(page.locator(".live-badge")).toHaveText("ПАУЗА");
  await page.getByRole("button", { name: "Продолжить поток" }).click();
  await page.locator("nav").getByRole("button", { name: /Правила алертов/ }).click();
  await expect(page.getByRole("heading", { name: "Правила алертов", exact: true, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Создать правило" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Название", { exact: true }).fill(`UI QA ${unique}`);
  await dialog.getByLabel("Сообщение содержит").fill(`UI_SENTINEL_${unique}`);
  await dialog.getByRole("button", { name: "Сохранить правило" }).click();
  await expect(page.getByRole("button", { name: `UI QA ${unique}`, exact: true })).toBeVisible();
  await page.getByRole("button", { name: `UI QA ${unique}`, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Удалить", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Точно удалить?" }).click();
  await expect(page.getByRole("button", { name: `UI QA ${unique}`, exact: true })).toHaveCount(0);
  await page.locator("nav").getByRole("button", { name: /^Серверы/ }).click();
  await page.getByRole("button", { name: "Добавить сервер", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Название сервера").fill("sample-vps");
  await page.getByRole("dialog").getByLabel("IP-адрес или домен").fill("203.0.113.1");
  await page.getByRole("button", { name: "Отмена", exact: true }).click();
  await page.locator("nav").getByRole("button", { name: "Telegram", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Telegram", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByLabel("Chat ID или публичный канал")).toBeVisible();
  await page.getByRole("button", { name: "Документация", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Скачать агент" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Logpulse — обзор" }).click();
  await page.getByRole("button", { name: /Уведомления,/ }).click();
  await expect(page.getByRole("heading", { name: "Центр уведомлений" })).toBeVisible();
  await page.getByRole("button", { name: "Прочитать все" }).click();
  await expect(page.locator(".modal-head p")).toContainText("0 непрочитанных");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(page.getByLabel("Поиск по сообщениям")).toBeFocused();
  const mobileContext = await browser.newContext({ ...contextOptions, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const mobile = await mobileContext.newPage();
  mobile.on("pageerror", error => errors.push(error.message));
  await mobile.goto(base, { waitUntil: "networkidle" });
  await mobile.evaluate(() => document.fonts.ready);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
  assert.equal(await mobile.evaluate(() => window.innerWidth), 390);
  await mobile.screenshot({ path: ".artifacts/mobile.png", fullPage: true });
  await mobile.getByRole("button", { name: "Открыть меню" }).click();
  await mobile.locator("nav").getByRole("button", { name: /Правила алертов/ }).click();
  await expect(mobile.getByRole("heading", { name: "Правила алертов", exact: true, level: 1 })).toBeVisible();
  await mobileContext.close();
  assert.deepEqual(errors, []);
  console.log("PASS: desktop and mobile layout, filters, event drawer, pause, rule create/delete, server form, Telegram setup, help, notifications and keyboard search");
  console.log("Screenshots: .artifacts/desktop.png and .artifacts/mobile.png");
} finally {
  await browser.close();
  const remaining = (await request("/api/dashboard?demo=0")).data.rules.find(r => r.name === `UI QA ${unique}`);
  if (remaining) await request("/api/rules", "DELETE", { id: remaining.id });
}
console.log("ALL SMOKE TESTS PASSED");
