import type { CollectionPolicy, CollectorKind, CollectorStats, WazuhMetadata } from "./collection";
export type Level = "INFO" | "WARN" | "ERROR" | "DEBUG";
export type Range = "1h" | "24h" | "7d";
export type View = "overview" | "logs" | "rules" | "servers" | "telegram" | "settings" | "collection" | "wazuh";
export interface LogEntry {
  id: string; serverId: string; serverName: string; timestamp: string; level: Level; source: string; message: string;
  origin?: CollectorKind; wazuh?: WazuhMetadata | null;
}
export interface ServerItem {
  id: string; name: string; host: string; environment: string; lastSeen: string | null; online: boolean; events: number;
  kind?: CollectorKind; collectionPolicy?: CollectionPolicy; policyUpdatedAt?: string; policyFetchedAt?: string | null;
  acceptedCount?: number; filteredCount?: number; rejectedCount?: number; collectorStats?: CollectorStats | null; lastFilterReason?: string | null; lastEventAt?: string | null;
}
export interface RuleItem {
  id: string; name: string; description: string; pattern: string; level: string; source: string; threshold: number;
  windowMinutes: number; cooldownMinutes: number; enabled: boolean; triggerCount: number; createdAt: string;
}
export interface AlertItem {
  id: string; ruleId: string | null; ruleName: string; serverId: string; serverName: string; message: string; eventsCount: number;
  status: string; acknowledged: boolean; createdAt: string; deliveredAt: string | null; origin?: CollectorKind;
}
export interface SettingsData { chatId: string; enabled: boolean; retentionDays: number; botConfigured: boolean; secured: boolean }
export interface ChartPoint { at: string; info: number; warn: number; error: number }
export interface DashboardData {
  demo: boolean; now: string; range: Range;
  stats: { total: number; errors: number; warnings: number; alerts: number; online: number; totalServers: number; totalChange: number; errorChange: number };
  series: ChartPoint[]; servers: ServerItem[]; rules: RuleItem[]; logs: LogEntry[]; logTotal: number; page: number; pageSize: number; alerts: AlertItem[]; settings: SettingsData;
}
export interface DashboardQuery { range?: string; server?: string; level?: string; q?: string; page?: string; limit?: string; demo?: string; origin?: string }
export const RANGE_MS: Record<Range, number> = { "1h": 3_600_000, "24h": 86_400_000, "7d": 604_800_000 };
export const LEVELS: Level[] = ["INFO", "WARN", "ERROR", "DEBUG"];
