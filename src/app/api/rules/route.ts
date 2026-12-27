import { db } from "@/db";
import { alertRules } from "@/db/schema";
import { count, eq, sql } from "drizzle-orm";
import { apiError, HttpError, mutationGuard, numberField, readJson, textField } from "@/lib/api";
import { ensureDefaults, uuidPattern } from "@/lib/data";
export const dynamic = "force-dynamic";
function fields(body: Record<string, unknown>) {
  const level = textField(body.level || "ALL", "Уровень", 10);
  if (!["ALL", "INFO", "WARN", "ERROR", "DEBUG"].includes(level)) throw new HttpError("Неизвестный уровень события.");
  return { name: textField(body.name, "Название", 100), description: textField(body.description || "", "Описание", 250, false), pattern: textField(body.pattern, "Текст для поиска", 300), source: textField(body.source || "", "Источник", 80, false), level, threshold: numberField(body.threshold ?? 1, "Количество событий", 1, 10000), windowMinutes: numberField(body.windowMinutes ?? 5, "Интервал", 1, 1440), cooldownMinutes: numberField(body.cooldownMinutes ?? 15, "Пауза", 1, 1440) };
}
export async function POST(request: Request) {
  try {
    mutationGuard(request); await ensureDefaults();
    const body = await readJson(request);
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") throw new HttpError("enabled должен быть boolean.");
    const values = { ...fields(body), enabled: typeof body.enabled === "boolean" ? body.enabled : true };
    const rule = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('logpulse:rules:create'))`);
      const [total] = await tx.select({ n: count() }).from(alertRules);
      if (total.n >= 40) throw new HttpError("Можно создать до 40 правил.");
      const [created] = await tx.insert(alertRules).values(values).returning();
      return created;
    });
    return Response.json({ rule }, { status: 201 });
  } catch (error) { return apiError(error); }
}
export async function PATCH(request: Request) {
  try {
    mutationGuard(request);
    const body = await readJson(request);
    if (typeof body.id !== "string" || !uuidPattern.test(body.id)) throw new HttpError("Некорректный ID правила.");
    const updates = typeof body.name === "string" ? { ...fields(body), ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}) } : typeof body.enabled === "boolean" ? { enabled: body.enabled } : null;
    if (!updates) throw new HttpError("Нет изменений для сохранения.");
    const [rule] = await db.update(alertRules).set(updates).where(eq(alertRules.id, body.id)).returning();
    if (!rule) throw new HttpError("Правило не найдено.", 404);
    return Response.json({ rule });
  } catch (error) { return apiError(error); }
}
export async function DELETE(request: Request) {
  try {
    mutationGuard(request);
    const body = await readJson(request);
    if (typeof body.id !== "string" || !uuidPattern.test(body.id)) throw new HttpError("Некорректный ID правила.");
    const deleted = await db.delete(alertRules).where(eq(alertRules.id, body.id)).returning({ id: alertRules.id });
    if (!deleted.length) throw new HttpError("Правило не найдено.", 404);
    return Response.json({ ok: true });
  } catch (error) { return apiError(error); }
}
