import { db } from "@/db";
import { servers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { apiError, HttpError, mutationGuard, readJson } from "@/lib/api";
import { collectionPolicy, decideCollection, validateCollectionPolicy, wazuhNotificationCandidate, type CollectorKind } from "@/lib/collection";
import { getSettings, uuidPattern } from "@/lib/data";
import { parseEvent } from "@/lib/parser";
import { parseWazuhAlert } from "@/lib/wazuh";
export const dynamic = "force-dynamic";
function policyInput(value: unknown, kind: CollectorKind) {
  try { return validateCollectionPolicy(value, kind); } catch (error) { throw new HttpError(error instanceof Error ? error.message : "Некорректная политика."); }
}
export async function PATCH(request: Request) {
  try {
    mutationGuard(request); const body = await readJson(request);
    if (typeof body.serverId !== "string" || !uuidPattern.test(body.serverId)) throw new HttpError("Укажите реальный ID подключения.");
    const [server] = await db.select().from(servers).where(eq(servers.id, body.serverId));
    if (!server) throw new HttpError("Подключение не найдено.", 404);
    const policy = policyInput(body.policy, server.kind as CollectorKind);
    const updatedAt = new Date();
    await db.update(servers).set({ collectionPolicy: policy, policyUpdatedAt: updatedAt }).where(eq(servers.id, server.id));
    return Response.json({ ok: true, policy, updatedAt: updatedAt.toISOString() });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    mutationGuard(request); const body = await readJson(request);
    if (body.kind !== undefined && body.kind !== "logs" && body.kind !== "wazuh") throw new HttpError("Тип примера: logs или wazuh.");
    let kind: CollectorKind = body.kind === "wazuh" ? "wazuh" : "logs";
    let saved: unknown = null;
    if (body.serverId !== undefined) {
      if (typeof body.serverId !== "string" || !uuidPattern.test(body.serverId)) throw new HttpError("Некорректный ID подключения.");
      const [server] = await db.select().from(servers).where(eq(servers.id, body.serverId));
      if (!server) throw new HttpError("Подключение не найдено.", 404);
      kind = server.kind as CollectorKind; saved = server.collectionPolicy;
    }
    const policy = body.policy === undefined ? collectionPolicy(saved, kind) : policyInput(body.policy, kind);
    const now = new Date();
    const event = kind === "wazuh" ? parseWazuhAlert(body.sample, now) : { ...parseEvent(body.sample, now), origin: "logs" as const, wazuh: null };
    const settings = await getSettings();
    const decision = decideCollection(policy, kind, event, now.getTime(), settings.retentionDays);
    return Response.json({ decision, normalized: { ...event, timestamp: event.timestamp.toISOString() }, notificationCandidate: decision.collect && kind === "wazuh" && wazuhNotificationCandidate(policy, event, now.getTime()), note: "Только проверка: запись и отправка не выполняются. Текущая пауза и готовность Telegram не учитываются." });
  } catch (error) { return apiError(error); }
}
