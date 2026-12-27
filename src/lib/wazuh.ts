import { HttpError } from "./api";
import { dbText, redact } from "./redaction";
import type { WazuhMetadata } from "./collection";
import type { Level } from "./types";

function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function clean(value: unknown, max: number): string { return typeof value === "string" || typeof value === "number" ? dbText(redact(String(value).trim().slice(0, max * 2)), max) : ""; }
function strings(value: unknown, max = 100): string[] { return Array.isArray(value) ? [...new Set(value.filter(v => typeof v === "string").slice(0, max).map(v => clean(v, 100)).filter(Boolean))] : []; }

export function parseWazuhAlert(value: unknown, now = new Date()) {
  const alert = record(value), rule = record(alert.rule), manager = record(alert.manager), agent = record(alert.agent);
  if (!Object.keys(alert).length || !Object.keys(rule).length) throw new HttpError("Ожидается JSON-алерт Wazuh 4.x с объектом rule. Wazuh 5/WCS этим коннектором не поддерживается.");
  const alertId = typeof alert.id === "string" ? alert.id.trim() : "";
  if (!/^[a-zA-Z0-9._:-]{1,128}$/.test(alertId)) throw new HttpError("У алерта должен быть исходный Wazuh id (до 128 символов).");
  const ruleId = typeof rule.id === "string" || typeof rule.id === "number" ? String(rule.id) : "";
  if (!/^\d{1,20}$/.test(ruleId)) throw new HttpError("У алерта должен быть числовой rule.id.");
  const ruleLevel = rule.level;
  if (typeof ruleLevel !== "number" || !Number.isInteger(ruleLevel) || ruleLevel < 0 || ruleLevel > 16) throw new HttpError("rule.level должен быть целым числом от 0 до 16.");
  const managerName = clean(manager.name, 128);
  if (!managerName) throw new HttpError("Укажите исходное manager.name для стабильной дедупликации.");
  if (typeof alert.timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(alert.timestamp)) throw new HttpError("timestamp Wazuh должен быть ISO-временем с часовым поясом.");
  const timestamp = new Date(alert.timestamp);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.getTime() > now.getTime() + 60000) throw new HttpError("Некорректное время Wazuh или часы Manager опережают сервер более чем на минуту.");
  const agentId = clean(agent.id, 20);
  if (agentId && !/^\d{1,20}$/.test(agentId)) throw new HttpError("Некорректный agent.id Wazuh.");
  const description = clean(rule.description, 500) || `Сработало правило Wazuh ${ruleId}`;
  const metadata: WazuhMetadata = { alertId, manager: managerName, ruleId, ruleLevel, description, groups: strings(rule.groups), agentId: agentId || null, agentName: clean(agent.name, 128) || null, agentIp: clean(agent.ip, 80) || null, decoder: clean(record(alert.decoder).name, 80) || null, location: clean(alert.location, 250) || null, mitre: strings(record(rule.mitre).id, 30), syscheckPath: clean(record(alert.syscheck).path, 350) || null };
  const fullLog = clean(alert.full_log, 8000);
  const message = dbText(redact(`[Wazuh #${ruleId} · level ${ruleLevel}] ${description}${fullLog ? "\n" + fullLog : ""}`), 8000);
  const level: Level = ruleLevel >= 12 ? "ERROR" : ruleLevel >= 7 ? "WARN" : "INFO";
  return { timestamp: new Date(Math.min(timestamp.getTime(), now.getTime())), level, source: "wazuh", origin: "wazuh" as const, externalId: JSON.stringify([managerName, alertId]), message, wazuh: metadata };
}
