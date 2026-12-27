import { db } from "@/db";
import { alerts, logEvents, servers } from "@/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { apiError, HttpError, readJson } from "@/lib/api";
import { authenticateCollector, collectorUpdate, telemetry } from "@/lib/collector";
import { collectionPolicy, decideCollection, wazuhNotificationCandidate } from "@/lib/collection";
import { getSettings } from "@/lib/data";
import { parseWazuhAlert } from "@/lib/wazuh";
import { sendTelegram } from "@/lib/telegram";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const server = await authenticateCollector(request, "wazuh");
    const body = await readJson(request);
    if (!Array.isArray(body.alerts) || body.alerts.length > 200) throw new HttpError("Передайте массив alerts: максимум 200 Wazuh-алертов за запрос.");
    const now = new Date(), policy = collectionPolicy(server.collectionPolicy, "wazuh"), settings = await getSettings();
    const valid: (ReturnType<typeof parseWazuhAlert> & { serverId: string })[] = [];
    const rejected: { index: number; error: string }[] = [];
    let filtered = 0, filterReason: string | null = null;
    for (let i = 0; i < body.alerts.length; i++) {
      try {
        const event = parseWazuhAlert(body.alerts[i], now);
        const decision = decideCollection(policy, "wazuh", event, now.getTime(), settings.retentionDays);
        if (decision.collect) valid.push({ ...event, serverId: server.id });
        else { filtered++; filterReason = decision.label; }
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        rejected.push({ index: i, error: error.message });
      }
    }
    const result = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${server.id}))`);
      const inserted = valid.length ? await tx.insert(logEvents).values(valid).onConflictDoNothing().returning() : [];
      await tx.update(servers).set(collectorUpdate(now, inserted.length, filtered, rejected.length, filterReason, telemetry(body.collector, now))).where(eq(servers.id, server.id));
      const groups = new Map<string, typeof inserted>();
      for (const event of inserted) {
        if (!event.wazuh || !wazuhNotificationCandidate(policy, event, now.getTime())) continue;
        const key = JSON.stringify([event.wazuh.manager, event.wazuh.agentId || "", event.wazuh.ruleId]);
        const group = groups.get(key) || []; group.push(event); groups.set(key, group);
      }
      const notifications: { alert: typeof alerts.$inferSelect; event: typeof inserted[number] }[] = [];
      for (const [routingKey, group] of groups) {
        const [last] = await tx.select({ createdAt: alerts.createdAt }).from(alerts).where(and(eq(alerts.serverId, server.id), eq(alerts.origin, "wazuh"), eq(alerts.routingKey, routingKey))).orderBy(desc(alerts.createdAt)).limit(1);
        if (last && now.getTime() - last.createdAt.getTime() < policy.wazuh.cooldownMinutes * 60000) continue;
        const event = group[group.length - 1], metadata = event.wazuh!;
        const [alert] = await tx.insert(alerts).values({ ruleId: null, ruleName: `Wazuh #${metadata.ruleId} · ${metadata.description}`, serverId: server.id, message: event.message, eventsCount: group.length, origin: "wazuh", routingKey }).returning();
        notifications.push({ alert, event });
      }
      return { inserted, notifications };
    });
    if (result.notifications.length) {
      const lines = result.notifications.slice(0, 10).map(({ event, alert }) => { const m = event.wazuh!; return `• Level ${m.ruleLevel} · #${m.ruleId} · ${(m.agentName || m.agentId || "узел не указан").slice(0, 70)}\n${m.description.slice(0, 110)} (${alert.eventsCount})`; });
      const message = ["🔔 Wazuh → Logpulse", `Коннектор: ${server.name}`, `Новых групп событий: ${result.notifications.length}`, "", ...lines, ...(result.notifications.length > 10 ? [`Ещё ${result.notifications.length - 10} групп — подробности в Logpulse.`] : []), "", ...(policy.wazuh.dashboardUrl ? [`Wazuh: ${policy.wazuh.dashboardUrl}`] : []), "Детекция выполнена Wazuh. Logpulse — доставка и просмотр."].join("\n");
      const delivery = await sendTelegram(message);
      await db.update(alerts).set({ status: delivery.ok ? "sent" : delivery.skipped ? "unconfigured" : "failed", deliveryError: delivery.error || null, deliveredAt: delivery.ok ? new Date() : null }).where(inArray(alerts.id, result.notifications.map(n => n.alert.id)));
    }
    return Response.json({ ok: true, accepted: result.inserted.length, duplicates: valid.length - result.inserted.length, filtered, rejected: rejected.length, rejectedIndices: rejected.map(r => r.index), errors: rejected.slice(0, 10), alerts: result.notifications.length });
  } catch (error) { return apiError(error); }
}
