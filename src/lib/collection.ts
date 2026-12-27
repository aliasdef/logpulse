export type CollectorKind = "logs" | "wazuh";
export type CollectionLevel = "INFO" | "WARN" | "ERROR" | "DEBUG";
export interface WazuhMetadata {
  alertId: string; manager: string; ruleId: string; ruleLevel: number; description: string;
  groups: string[]; agentId: string | null; agentName: string | null; agentIp: string | null;
  decoder: string | null; location: string | null; mitre: string[]; syscheckPath: string | null;
}
export interface CollectorStats { read: number; filtered: number; invalid: number; queue: number; reportedAt: string }
export interface CollectionPolicy {
  version: 1; enabled: boolean; levels: CollectionLevel[]; sources: string[]; excludedSources: string[];
  includeText: string[]; excludeText: string[];
  wazuh: { minLevel: number; groups: string[]; excludedGroups: string[]; ruleIds: string[]; excludedRuleIds: string[]; agentIds: string[]; notify: boolean; notifyMinLevel: number; cooldownMinutes: number; notificationMaxAgeMinutes: number; dashboardUrl: string };
}
export interface CollectionEvent { level: string; source: string; message: string; timestamp: Date | string; wazuh?: WazuhMetadata | null }
export interface CollectionDecision { collect: boolean; reason: string; label: string }

export function defaultCollectionPolicy(kind: CollectorKind, operational = false): CollectionPolicy {
  return { version: 1, enabled: true, levels: operational && kind === "logs" ? ["WARN", "ERROR"] : ["INFO", "WARN", "ERROR", "DEBUG"], sources: [], excludedSources: operational && kind === "logs" ? ["sshd", "auth", "auth.log", "syslog", "audit", "auditd", "wazuh"] : [], includeText: [], excludeText: [],
    wazuh: { minLevel: 7, groups: [], excludedGroups: [], ruleIds: [], excludedRuleIds: [], agentIds: [], notify: false, notifyMinLevel: 12, cooldownMinutes: 15, notificationMaxAgeMinutes: 15, dashboardUrl: "" } };
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Политика должна быть JSON-объектом.");
  return value as Record<string, unknown>;
}
function flag(value: unknown, fallback: boolean, label: string) { if (value === undefined) return fallback; if (typeof value !== "boolean") throw new Error(`${label}: ожидается true или false.`); return value; }
function integer(value: unknown, fallback: number, min: number, max: number, label: string) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error(`${label}: целое число от ${min} до ${max}.`);
  return value;
}
function list(value: unknown, fallback: string[], label: string, numeric = false): string[] {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value) || value.length > 50 || value.some(v => typeof v !== "string" || !v.trim() || v.length > 160 || (numeric && !/^\d{1,20}$/.test(v.trim())))) throw new Error(`${label}: до 50 непустых значений, до 160 символов${numeric ? ", только числовые ID" : ""}.`);
  return [...new Set((value as string[]).map(v => v.trim()))];
}
export function validateCollectionPolicy(value: unknown, kind: CollectorKind): CollectionPolicy {
  const input = object(value), base = defaultCollectionPolicy(kind);
  if (input.version !== undefined && input.version !== 1) throw new Error("Поддерживается версия политики 1.");
  const w = input.wazuh === undefined ? {} : object(input.wazuh);
  const levels = list(input.levels, base.levels, "Уровни");
  if (!levels.length || levels.some(v => !["INFO", "WARN", "ERROR", "DEBUG"].includes(v))) throw new Error("Выберите хотя бы один уровень INFO, WARN, ERROR или DEBUG.");
  let dashboardUrl = "";
  if (w.dashboardUrl !== undefined && (typeof w.dashboardUrl !== "string" || w.dashboardUrl.length > 500)) throw new Error("URL Wazuh: строка до 500 символов.");
  if (typeof w.dashboardUrl === "string" && w.dashboardUrl.trim()) {
    let url: URL; try { url = new URL(w.dashboardUrl.trim()); } catch { throw new Error("Укажите корректный HTTPS-адрес Wazuh Dashboard."); }
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) || url.username || url.password || url.search) throw new Error("Адрес Wazuh должен использовать HTTPS, без пароля и query-параметров. HTTP разрешён только для localhost.");
    dashboardUrl = url.toString();
  }
  return { version: 1, enabled: flag(input.enabled, true, "Сбор"), levels: levels as CollectionLevel[], sources: list(input.sources, [], "Источники"), excludedSources: list(input.excludedSources, [], "Исключённые источники"), includeText: list(input.includeText, [], "Включающие подстроки"), excludeText: list(input.excludeText, [], "Исключающие подстроки"), wazuh: {
    minLevel: integer(w.minLevel, 7, 0, 16, "Уровень Wazuh"), groups: list(w.groups, [], "Группы"), excludedGroups: list(w.excludedGroups, [], "Исключённые группы"), ruleIds: list(w.ruleIds, [], "ID правил", true), excludedRuleIds: list(w.excludedRuleIds, [], "Исключённые ID правил", true), agentIds: list(w.agentIds, [], "ID агентов", true), notify: flag(w.notify, false, "Telegram"), notifyMinLevel: integer(w.notifyMinLevel, 12, 0, 16, "Уровень уведомлений"), cooldownMinutes: integer(w.cooldownMinutes, 15, 1, 1440, "Пауза уведомлений"), notificationMaxAgeMinutes: integer(w.notificationMaxAgeMinutes, 15, 1, 1440, "Возраст уведомления"), dashboardUrl,
  } };
}
export function collectionPolicy(value: unknown, kind: CollectorKind): CollectionPolicy {
  if (value === null || value === undefined) return defaultCollectionPolicy(kind);
  try { return validateCollectionPolicy(value, kind); }
  catch { return { ...defaultCollectionPolicy(kind), enabled: false }; }
}
export function decideCollection(policy: CollectionPolicy, kind: CollectorKind, event: CollectionEvent, now = Date.now(), retentionDays = 30): CollectionDecision {
  const no = (reason: string, label: string) => ({ collect: false, reason, label });
  if (!policy.enabled) return no("paused", "Сбор приостановлен политикой.");
  if (new Date(event.timestamp).getTime() < now - retentionDays * 86400000) return no("expired", "Событие старше срока хранения.");
  const lower = (items: string[]) => items.map(v => v.toLowerCase());
  if (kind === "wazuh") {
    const meta = event.wazuh;
    if (!meta) return no("wrong_format", "Ожидается структурированный JSON-алерт Wazuh 4.x.");
    const groups = lower(meta.groups);
    if (policy.wazuh.excludedRuleIds.includes(meta.ruleId)) return no("excluded_rule", "ID правила находится в исключениях.");
    if (lower(policy.wazuh.excludedGroups).some(g => groups.includes(g))) return no("excluded_group", "Группа находится в исключениях.");
    if (meta.ruleLevel < policy.wazuh.minLevel) return no("wazuh_level", `Уровень Wazuh ниже ${policy.wazuh.minLevel}.`);
    if (policy.wazuh.ruleIds.length && !policy.wazuh.ruleIds.includes(meta.ruleId)) return no("wazuh_rule", "ID правила отсутствует в разрешённом списке.");
    if (policy.wazuh.groups.length && !lower(policy.wazuh.groups).some(g => groups.includes(g))) return no("wazuh_group", "Нет разрешённой группы Wazuh.");
    if (policy.wazuh.agentIds.length && (!meta.agentId || !policy.wazuh.agentIds.includes(meta.agentId))) return no("wazuh_agent", "Агент отсутствует в разрешённом списке.");
  } else {
    if (lower(policy.excludedSources).includes(event.source.toLowerCase())) return no("excluded_source", "Источник исключён политикой.");
    if (policy.sources.length && !lower(policy.sources).includes(event.source.toLowerCase())) return no("source", "Источник отсутствует в разрешённом списке.");
    if (!policy.levels.includes(event.level as CollectionLevel)) return no("level", "Уровень события не выбран для сбора.");
  }
  const message = event.message.toLowerCase();
  if (lower(policy.excludeText).some(text => message.includes(text))) return no("excluded_text", "Сообщение совпало с исключающей подстрокой.");
  if (policy.includeText.length && !lower(policy.includeText).some(text => message.includes(text))) return no("include_text", "Нет совпадения с разрешёнными подстроками.");
  return { collect: true, reason: "accepted", label: "Событие соответствует всем условиям сбора." };
}
export function wazuhNotificationCandidate(policy: CollectionPolicy, event: CollectionEvent, now = Date.now()) {
  return Boolean(policy.enabled && policy.wazuh.notify && event.wazuh && event.wazuh.ruleLevel >= policy.wazuh.notifyMinLevel && now - new Date(event.timestamp).getTime() <= policy.wazuh.notificationMaxAgeMinutes * 60000);
}
