import { db } from "@/db";
import { alertRules, alerts, logEvents, servers } from "@/db/schema";
import { and, count, desc, eq, gte, ilike, inArray, sql } from "drizzle-orm";
import { apiError, HttpError, readJson } from "@/lib/api";
import { escapeLike, getSettings } from "@/lib/data";
import { parseEvent } from "@/lib/parser";
import { sendTelegram } from "@/lib/telegram";
import { authenticateCollector, collectorUpdate, telemetry } from "@/lib/collector";
import { collectionPolicy, decideCollection } from "@/lib/collection";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const server = await authenticateCollector(request, "logs");
    const body = await readJson(request);
    if (!Array.isArray(body.events) || body.events.length > 200) throw new HttpError("Передайте массив events: максимум 200 событий за запрос.");
    const now = new Date(), settings = await getSettings(), policy = collectionPolicy(server.collectionPolicy, "logs");
    // One bad event must not block the whole batch: the agent would retry it forever.
    const rejected: { index: number; error: string }[] = [];
    const evaluated = body.events.flatMap((value, index) => {
      try {
        const event = { ...parseEvent(value, now), serverId: server.id, origin: "logs" };
        return [{ event, decision: decideCollection(policy, "logs", event, now.getTime(), settings.retentionDays) }];
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        rejected.push({ index, error: error.message });
        return [];
      }
    });
    const events = evaluated.filter(item => item.decision.collect).map(item => item.event);
    const rejectedByPolicy = evaluated.filter(item => !item.decision.collect);
    const result = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${server.id}))`);
      const inserted = events.length ? await tx.insert(logEvents).values(events).onConflictDoNothing().returning() : [];
      await tx.update(servers).set(collectorUpdate(now, inserted.length, rejectedByPolicy.length, rejected.length, rejectedByPolicy[rejectedByPolicy.length - 1]?.decision.label || null, telemetry(body.collector, now))).where(eq(servers.id, server.id));
      const createdAlerts: (typeof alerts.$inferSelect)[] = [];
      if (inserted.length) {
        const rules = await tx.select().from(alertRules).where(eq(alertRules.enabled, true));
        for (const rule of rules) {
          const relevant = inserted.filter(event => event.message.toLowerCase().includes(rule.pattern.toLowerCase()) && (rule.level === "ALL" || event.level === rule.level) && (!rule.source || event.source.toLowerCase() === rule.source.toLowerCase()));
          if (!relevant.length) continue;
          const [lastAlert] = await tx.select({ createdAt: alerts.createdAt }).from(alerts).where(and(eq(alerts.serverId, server.id), eq(alerts.ruleId, rule.id))).orderBy(desc(alerts.createdAt)).limit(1);
          if (lastAlert && now.getTime() - lastAlert.createdAt.getTime() < rule.cooldownMinutes * 60000) continue;
          const [matches] = await tx.select({ total: count() }).from(logEvents).where(and(eq(logEvents.serverId, server.id), eq(logEvents.origin, "logs"), gte(logEvents.receivedAt, new Date(now.getTime() - rule.windowMinutes * 60000)), ilike(logEvents.message, `%${escapeLike(rule.pattern)}%`), rule.level !== "ALL" ? eq(logEvents.level, rule.level) : undefined, rule.source ? ilike(logEvents.source, escapeLike(rule.source)) : undefined));
          if (matches.total < rule.threshold) continue;
          const [alert] = await tx.insert(alerts).values({ ruleId: rule.id, ruleName: rule.name, serverId: server.id, message: relevant[relevant.length - 1].message, eventsCount: matches.total }).returning();
          createdAlerts.push(alert);
        }
      }
      return { accepted: inserted.length, alerts: createdAlerts };
    });
    if (result.alerts.length) {
      const text = ["🔔 Logpulse · новые события", `Сервер: ${server.name}`, "", ...result.alerts.map(a => `• ${a.ruleName.slice(0, 60)} — ${a.eventsCount} событий`), "", "Последнее событие:", result.alerts[result.alerts.length - 1].message.slice(0, 600), "", now.toISOString()].join("\n");
      const delivery = await sendTelegram(text);
      await db.update(alerts).set({ status: delivery.ok ? "sent" : delivery.skipped ? "unconfigured" : "failed", deliveryError: delivery.error || null, deliveredAt: delivery.ok ? new Date() : null }).where(inArray(alerts.id, result.alerts.map(a => a.id)));
    }
    return Response.json({ ok: true, accepted: result.accepted, duplicates: events.length - result.accepted, filtered: rejectedByPolicy.length, rejected: rejected.length, rejectedIndices: rejected.map(r => r.index), errors: rejected.slice(0, 10), alerts: result.alerts.length });
  } catch (error) { return apiError(error); }
}
