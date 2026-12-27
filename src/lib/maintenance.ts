import { db } from "@/db";
import { alerts, logEvents, servers } from "@/db/schema";
import { and, eq, gte, inArray, lt, or } from "drizzle-orm";
import { getSettings } from "./data";
import { sendTelegram } from "./telegram";

const INTERVAL_MS = 60_000;
const RETRY_WINDOW_MS = 3_600_000;

/** Retention cleanup: runs even when no collector is sending anything. */
export async function cleanup(now = Date.now()) {
  const { retentionDays } = await getSettings();
  const limit = new Date(now - retentionDays * 86_400_000);
  await db.delete(logEvents).where(lt(logEvents.timestamp, limit));
  await db.delete(alerts).where(lt(alerts.createdAt, limit));
}

/** Re-sends failed (or interrupted) Telegram alerts for up to one hour. */
export async function retryDeliveries(now = Date.now()) {
  const waiting = await db.select({ id: alerts.id, ruleName: alerts.ruleName, message: alerts.message, eventsCount: alerts.eventsCount, serverName: servers.name })
    .from(alerts).innerJoin(servers, eq(alerts.serverId, servers.id))
    .where(and(gte(alerts.createdAt, new Date(now - RETRY_WINDOW_MS)), or(eq(alerts.status, "failed"), and(eq(alerts.status, "pending"), lt(alerts.createdAt, new Date(now - 120_000))))))
    .orderBy(alerts.createdAt).limit(5);
  for (const alert of waiting) {
    const delivery = await sendTelegram(["🔔 Logpulse · повторная доставка", `Сервер: ${alert.serverName}`, `• ${alert.ruleName.slice(0, 100)} — ${alert.eventsCount} событий`, "", alert.message.slice(0, 600)].join("\n"));
    await db.update(alerts).set({ status: delivery.ok ? "sent" : delivery.skipped ? "unconfigured" : "failed", deliveryError: delivery.error || null, deliveredAt: delivery.ok ? new Date() : null }).where(inArray(alerts.id, [alert.id]));
    if (!delivery.ok) break;
  }
}

const state = globalThis as typeof globalThis & { __logpulseMaintenance?: NodeJS.Timeout };
export function startMaintenance() {
  if (state.__logpulseMaintenance) return;
  let running = false;
  state.__logpulseMaintenance = setInterval(async () => {
    if (running) return;
    running = true;
    try { await cleanup(); await retryDeliveries(); }
    catch (error) { console.error("Logpulse maintenance error:", error instanceof Error ? error.name : "UnknownError"); }
    finally { running = false; }
  }, INTERVAL_MS);
  state.__logpulseMaintenance.unref();
}
