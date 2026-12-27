import { db } from "@/db";
import { adminConfigured } from "./auth";
import { alerts, alertRules, appSettings, logEvents, servers } from "@/db/schema";
import { and, count, desc, eq, gte, ilike, lt, or, sql, type SQL } from "drizzle-orm";
import { getDemoDashboard } from "./demo";
import { collectionPolicy, type CollectorKind } from "./collection";
import { RANGE_MS, type DashboardData, type DashboardQuery, type Level, type Range, type RuleItem, type SettingsData } from "./types";

const defaultRules = [
  { name: "Подозрительная SSH-активность", description: "5 неудачных попыток входа за 5 минут", pattern: "Failed password", source: "sshd", level: "ALL", threshold: 5, windowMinutes: 5, cooldownMinutes: 15 },
  { name: "Ошибки Nginx", description: "Повторяющиеся ошибки upstream", pattern: "upstream", source: "nginx", level: "ERROR", threshold: 3, windowMinutes: 5, cooldownMinutes: 15 },
  { name: "Недостаточно места на диске", description: "Ошибка записи на заполненный диск", pattern: "No space left", source: "", level: "ALL", threshold: 1, windowMinutes: 5, cooldownMinutes: 60 },
  { name: "Критическая ошибка приложения", description: "Критические события в приложении", pattern: "fatal", source: "", level: "ALL", threshold: 1, windowMinutes: 1, cooldownMinutes: 10 },
  { name: "Нехватка оперативной памяти", description: "События Out of memory / OOM", pattern: "Out of memory", source: "", level: "ALL", threshold: 1, windowMinutes: 5, cooldownMinutes: 30 },
];
let initialization: Promise<void> | null = null;
export function ensureDefaults(): Promise<void> {
  if (!initialization) initialization = db.transaction(async tx => {
    const created = await tx.insert(appSettings).values({ id: "main" }).onConflictDoNothing().returning();
    if (created.length) await tx.insert(alertRules).values(defaultRules);
  }).catch(error => { initialization = null; throw error; });
  return initialization;
}
export async function getSettings(): Promise<SettingsData> {
  await ensureDefaults();
  const [settings] = await db.select().from(appSettings).where(eq(appSettings.id, "main"));
  return { chatId: settings?.chatId || process.env.TELEGRAM_CHAT_ID || "", enabled: settings?.enabled ?? true, retentionDays: settings?.retentionDays ?? 30, botConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN), secured: adminConfigured() };
}
export function escapeLike(value: string) { return value.replace(/[\\%_]/g, "\\$&"); }
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function getDashboard(query: DashboardQuery = {}): Promise<DashboardData> {
  await ensureDefaults();
  const [serverRows, ruleRows, ruleCounts, settings] = await Promise.all([
    db.select({ id: servers.id, name: servers.name, host: servers.host, environment: servers.environment, kind: servers.kind, lastSeen: servers.lastSeen, collectionPolicy: servers.collectionPolicy, policyUpdatedAt: servers.policyUpdatedAt, policyFetchedAt: servers.policyFetchedAt, acceptedCount: servers.acceptedCount, filteredCount: servers.filteredCount, rejectedCount: servers.rejectedCount, collectorStats: servers.collectorStats, lastFilterReason: servers.lastFilterReason, lastEventAt: servers.lastEventAt }).from(servers).orderBy(servers.createdAt),
    db.select().from(alertRules).orderBy(alertRules.createdAt),
    db.select({ ruleId: alerts.ruleId, count: count() }).from(alerts).groupBy(alerts.ruleId), getSettings(),
  ]);
  const rules: RuleItem[] = ruleRows.map(r => ({ ...r, createdAt: r.createdAt.toISOString(), triggerCount: ruleCounts.find(c => c.ruleId === r.id)?.count || 0 }));
  if (query.demo === "1" || (query.demo !== "0" && !serverRows.length)) return getDemoDashboard(query, settings, rules);
  const now = new Date(), range: Range = query.range === "1h" || query.range === "7d" ? query.range : "24h";
  const duration = RANGE_MS[range], start = new Date(now.getTime() - duration);
  const serverId = query.server && uuidPattern.test(query.server) ? query.server : undefined;
  const origin = query.origin === "logs" || query.origin === "wazuh" ? query.origin : undefined;
  const scope: SQL[] = [gte(logEvents.timestamp, start), lt(logEvents.timestamp, new Date(now.getTime() + 1))];
  if (serverId) scope.push(eq(logEvents.serverId, serverId));
  if (origin) scope.push(eq(logEvents.origin, origin));
  const logFilters: SQL[] = [...scope];
  if (["INFO", "WARN", "ERROR", "DEBUG"].includes(query.level || "")) logFilters.push(eq(logEvents.level, query.level!));
  if (query.q?.trim()) {
    const pattern = `%${escapeLike(query.q.trim().slice(0, 200))}%`;
    logFilters.push(or(ilike(logEvents.message, pattern), ilike(logEvents.source, pattern), ilike(servers.name, pattern), ilike(sql`${logEvents.wazuh}->>'agentName'`, pattern), ilike(sql`${logEvents.wazuh}->>'ruleId'`, pattern))!);
  }
  const previousScope = and(gte(logEvents.timestamp, new Date(now.getTime() - duration * 2)), lt(logEvents.timestamp, start), serverId ? eq(logEvents.serverId, serverId) : undefined, origin ? eq(logEvents.origin, origin) : undefined);
  const bucket = sql<number>`floor(extract(epoch from (${logEvents.timestamp} - ${start.toISOString()}::timestamptz)) / ${duration / 48 / 1000})::int`;
  const alertScope = and(gte(alerts.createdAt, start), serverId ? eq(alerts.serverId, serverId) : undefined, origin ? eq(alerts.origin, origin) : undefined);
  const [summary, previous, totals, chartRows, serverCounts, alertRows, sentCount] = await Promise.all([
    db.select({ total: count(), errors: sql<number>`count(*) filter (where ${logEvents.level} = 'ERROR')::int`, warnings: sql<number>`count(*) filter (where ${logEvents.level} = 'WARN')::int` }).from(logEvents).where(and(...scope)),
    db.select({ total: count(), errors: sql<number>`count(*) filter (where ${logEvents.level} = 'ERROR')::int` }).from(logEvents).where(previousScope),
    db.select({ total: count() }).from(logEvents).innerJoin(servers, eq(logEvents.serverId, servers.id)).where(and(...logFilters)),
    db.select({ bucket, info: sql<number>`count(*) filter (where ${logEvents.level} in ('INFO', 'DEBUG'))::int`, warn: sql<number>`count(*) filter (where ${logEvents.level} = 'WARN')::int`, error: sql<number>`count(*) filter (where ${logEvents.level} = 'ERROR')::int` }).from(logEvents).where(and(...scope)).groupBy(sql`1`),
    db.select({ serverId: logEvents.serverId, total: count() }).from(logEvents).where(gte(logEvents.timestamp, start)).groupBy(logEvents.serverId),
    db.select({ id: alerts.id, ruleId: alerts.ruleId, ruleName: alerts.ruleName, serverId: alerts.serverId, serverName: servers.name, message: alerts.message, eventsCount: alerts.eventsCount, status: alerts.status, acknowledged: alerts.acknowledged, createdAt: alerts.createdAt, deliveredAt: alerts.deliveredAt, origin: alerts.origin }).from(alerts).innerJoin(servers, eq(alerts.serverId, servers.id)).where(alertScope).orderBy(desc(alerts.createdAt)).limit(50),
    db.select({ total: count() }).from(alerts).where(and(alertScope, eq(alerts.status, "sent"))),
  ]);
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.limit) || 6))), total = totals[0].total;
  const page = Math.min(Math.max(1, Math.floor(Number(query.page) || 1)), Math.max(1, Math.ceil(total / pageSize)));
  const logRows = await db.select({ id: logEvents.id, serverId: logEvents.serverId, serverName: servers.name, timestamp: logEvents.timestamp, level: logEvents.level, source: logEvents.source, message: logEvents.message, origin: logEvents.origin, wazuh: logEvents.wazuh }).from(logEvents).innerJoin(servers, eq(logEvents.serverId, servers.id)).where(and(...logFilters)).orderBy(desc(logEvents.timestamp)).offset((page - 1) * pageSize).limit(pageSize);
  const serverItems = serverRows.map(s => ({ ...s, kind: s.kind as CollectorKind, collectionPolicy: collectionPolicy(s.collectionPolicy, s.kind as CollectorKind), policyUpdatedAt: s.policyUpdatedAt.toISOString(), policyFetchedAt: s.policyFetchedAt?.toISOString() || null, lastEventAt: s.lastEventAt?.toISOString() || null, lastSeen: s.lastSeen?.toISOString() || null, online: Boolean(s.lastSeen && now.getTime() - s.lastSeen.getTime() < 90000), events: serverCounts.find(c => c.serverId === s.id)?.total || 0 }));
  const change = (current: number, old: number) => old ? Math.round((current - old) / old * 1000) / 10 : 0;
  return { demo: false, now: now.toISOString(), range,
    stats: { ...summary[0], alerts: sentCount[0].total, online: serverItems.filter(s => s.online).length, totalServers: serverItems.length, totalChange: change(summary[0].total, previous[0].total), errorChange: change(summary[0].errors, previous[0].errors) },
    series: Array.from({ length: 48 }, (_, i) => ({ at: new Date(start.getTime() + i * duration / 48).toISOString(), info: chartRows.find(p => p.bucket === i)?.info || 0, warn: chartRows.find(p => p.bucket === i)?.warn || 0, error: chartRows.find(p => p.bucket === i)?.error || 0 })),
    servers: serverItems, rules, logs: logRows.map(l => ({ ...l, origin: l.origin as CollectorKind, timestamp: l.timestamp.toISOString(), level: l.level as Level })), logTotal: total, page, pageSize,
    alerts: alertRows.map(a => ({ ...a, origin: a.origin as CollectorKind, createdAt: a.createdAt.toISOString(), deliveredAt: a.deliveredAt?.toISOString() || null })), settings,
  };
}
