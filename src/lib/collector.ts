import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { servers } from "@/db/schema";
import { HttpError } from "./api";
import { collectorBearer } from "./auth";
import type { CollectorKind, CollectorStats } from "./collection";

export async function authenticateCollector(request: Request, expected?: CollectorKind) {
  const token = collectorBearer(request.headers.get("authorization"));
  if (!token) throw new HttpError("Нужен токен агента в заголовке Authorization: Bearer.", 401, { "WWW-Authenticate": 'Bearer realm="Logpulse collector"' });
  const [server] = await db.select().from(servers).where(eq(servers.tokenHash, createHash("sha256").update(token).digest("hex")));
  if (!server) throw new HttpError("Недействительный токен агента.", 401);
  if (!["logs", "wazuh"].includes(server.kind) || (expected && server.kind !== expected)) throw new HttpError("Тип коннектора не соответствует этому endpoint. Проверьте LOGPULSE_MODE и токен.", 403);
  return { ...server, kind: server.kind as CollectorKind };
}
export function telemetry(value: unknown, now: Date): CollectorStats | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const stats = value as Record<string, unknown>;
  const fields = ["read", "filtered", "invalid", "queue"] as const;
  if (fields.some(key => typeof stats[key] !== "number" || !Number.isSafeInteger(stats[key]) || (stats[key] as number) < 0 || (stats[key] as number) > 1e12)) return undefined;
  return { read: stats.read as number, filtered: stats.filtered as number, invalid: stats.invalid as number, queue: stats.queue as number, reportedAt: now.toISOString() };
}
export function collectorUpdate(now: Date, accepted: number, filtered: number, rejected: number, reason: string | null, stats?: CollectorStats) {
  return { lastSeen: now, ...(accepted ? { lastEventAt: now } : {}), acceptedCount: sql`${servers.acceptedCount} + ${accepted}`, filteredCount: sql`${servers.filteredCount} + ${filtered}`, rejectedCount: sql`${servers.rejectedCount} + ${rejected}`, ...(reason ? { lastFilterReason: reason } : {}), ...(stats ? { collectorStats: stats } : {}) };
}
