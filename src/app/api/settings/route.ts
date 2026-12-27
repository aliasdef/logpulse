import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { eq } from "drizzle-orm";
import { apiError, HttpError, mutationGuard, numberField, readJson, textField } from "@/lib/api";
import { ensureDefaults, getSettings } from "@/lib/data";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request) {
  try {
    mutationGuard(request); await ensureDefaults();
    const body = await readJson(request);
    const updates: { chatId?: string; enabled?: boolean; retentionDays?: number } = {};
    if (body.chatId !== undefined) {
      updates.chatId = textField(body.chatId, "Chat ID", 100, false);
      if (updates.chatId && !/^(?:-?\d+|@[a-zA-Z][a-zA-Z0-9_]{4,})$/.test(updates.chatId)) throw new HttpError("Chat ID — это число (например, -1001234567890) или @имя_канала.");
    }
    if (body.enabled !== undefined) { if (typeof body.enabled !== "boolean") throw new HttpError("Некорректное состояние уведомлений."); updates.enabled = body.enabled; }
    if (body.retentionDays !== undefined) updates.retentionDays = numberField(body.retentionDays, "Срок хранения", 1, 365);
    if (!Object.keys(updates).length) throw new HttpError("Нет изменений для сохранения.");
    await db.update(appSettings).set(updates).where(eq(appSettings.id, "main"));
    return Response.json({ settings: await getSettings() });
  } catch (error) { return apiError(error); }
}
