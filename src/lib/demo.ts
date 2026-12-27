import type { AlertItem, ChartPoint, DashboardData, DashboardQuery, LogEntry, Range, RuleItem, ServerItem, SettingsData } from "./types";
import { RANGE_MS } from "./types";

const serverDefinitions = [
  { id: "demo-production", name: "production-01", host: "192.0.2.12", environment: "production" },
  { id: "demo-staging", name: "staging-01", host: "192.0.2.18", environment: "staging" },
  { id: "demo-database", name: "database-01", host: "192.0.2.5", environment: "production" },
];
const samples = [
  { level: "ERROR", source: "nginx", message: "upstream prematurely closed connection: GET /api/orders — 502 Bad Gateway" },
  { level: "WARN", source: "nginx", message: "upstream response time exceeded 2s: GET /api/users — 2.34s" },
  { level: "INFO", source: "app", message: "Background sync completed successfully: 128 items processed." },
  { level: "INFO", source: "nginx", message: '203.0.113.8 - "GET /api/health HTTP/1.1" 200 42' },
  { level: "ERROR", source: "app", message: "ConnectionError: connection to database timed out after 5000ms" },
  { level: "INFO", source: "app", message: "Deployment finished: application release is healthy." },
] as const;

let cache: { at: number; logs: LogEntry[] } | null = null;
function demoLogs(now: number) {
  if (cache && now - cache.at < 60_000) return cache.logs;
  const logs: LogEntry[] = [];
  const weights = Array.from({ length: 48 }, (_, i) => 260 + Math.sin(i * 0.8) * 80 + Math.cos(i * 1.7) * 45 + (i === 19 ? 500 : 0) + (i === 35 ? 700 : 0) + (i > 39 ? 120 : 0));
  const weightTotal = weights.reduce((a, b) => a + b, 0);
  let index = 0;
  for (let bucket = 47; bucket >= 0; bucket--) {
    const count = bucket === 0 ? 24892 - index : Math.floor(weights[bucket] / weightTotal * 24892);
    for (let n = count - 1; n >= 0; n--) {
      const sample = index < 6 ? samples[index] : index % 175 === 0 ? samples[0] : index % 43 === 0 ? samples[1] : samples[[2, 3, 5][index % 3]];
      const server = serverDefinitions[index < 6 ? [0, 0, 1, 0, 2, 0][index] : index % 3];
      logs.push({ id: `demo-${index}`, serverId: server.id, serverName: server.name, timestamp: new Date(now - 86_400_000 + bucket * 1_800_000 + (n + 0.8) / count * 1_800_000).toISOString(), ...sample });
      index++;
    }
  }
  cache = { at: now, logs };
  return logs;
}

export function getDemoDashboard(query: DashboardQuery, settings: SettingsData, rules: RuleItem[]): DashboardData {
  const now = Date.now();
  const range: Range = query.range === "1h" || query.range === "7d" ? query.range : "24h";
  const duration = RANGE_MS[range];
  const allLogs = demoLogs(now);
  const periodLogs = allLogs.filter(l => new Date(l.timestamp).getTime() > now - duration);
  const scoped = periodLogs.filter(l => query.origin !== "wazuh" && (!query.server || query.server === "all" || l.serverId === query.server));
  const search = (query.q || "").toLowerCase();
  const filtered = scoped.filter(l => (!query.level || query.level === "all" || l.level === query.level) && (!search || `${l.message} ${l.source} ${l.serverName}`.toLowerCase().includes(search)));
  const pageSize = Math.min(100, Math.max(1, Number(query.limit) || 6));
  const page = Math.min(Math.max(1, Number(query.page) || 1), Math.max(1, Math.ceil(filtered.length / pageSize)));
  const series: ChartPoint[] = Array.from({ length: 48 }, (_, i) => ({ at: new Date(now - duration + i * duration / 48).toISOString(), info: 0, warn: 0, error: 0 }));
  for (const log of scoped) {
    const bucket = Math.min(47, Math.max(0, Math.floor((new Date(log.timestamp).getTime() - (now - duration)) / (duration / 48))));
    series[bucket][log.level === "ERROR" ? "error" : log.level === "WARN" ? "warn" : "info"]++;
  }
  const servers: ServerItem[] = serverDefinitions.map(s => ({ ...s, online: true, lastSeen: new Date(now - 8000).toISOString(), events: periodLogs.filter(l => l.serverId === s.id).length }));
  const errorLogs = scoped.filter(l => l.level === "ERROR");
  const demoAlerts: AlertItem[] = errorLogs.filter((_, i) => i % 8 === 0).slice(0, 18).map((l, i) => ({ id: `demo-alert-${i}`, ruleId: rules[i % Math.max(1, rules.length)]?.id || null, ruleName: i % 3 === 0 ? "Ошибка upstream Nginx" : i % 3 === 1 ? "Ошибка приложения" : "Медленный ответ сервера", serverId: l.serverId, serverName: l.serverName, message: l.message, eventsCount: i % 3 === 0 ? 5 : 1, status: "demo", acknowledged: i > 2, createdAt: l.timestamp, deliveredAt: null }));
  return {
    demo: true, now: new Date(now).toISOString(), range,
    stats: { total: scoped.length, errors: errorLogs.length, warnings: scoped.filter(l => l.level === "WARN").length, alerts: demoAlerts.length, online: 3, totalServers: 3, totalChange: 12.8, errorChange: -8.4 },
    series, servers, rules: rules.map((r, i) => ({ ...r, triggerCount: [8, 4, 2, 3, 1][i % 5] })),
    logs: filtered.slice((page - 1) * pageSize, page * pageSize), logTotal: filtered.length, page, pageSize, alerts: demoAlerts, settings,
  };
}
