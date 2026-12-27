import { db } from "@/db";
import { alerts } from "@/db/schema";
import { eq } from "drizzle-orm";
import { apiError, HttpError, mutationGuard, readJson } from "@/lib/api";
import { uuidPattern } from "@/lib/data";
export async function PATCH(request: Request) {
  try {
    mutationGuard(request);
    const body = await readJson(request);
    if (body.all === true) await db.update(alerts).set({ acknowledged: true }).where(eq(alerts.acknowledged, false));
    else {
      if (typeof body.id !== "string" || !uuidPattern.test(body.id)) throw new HttpError("Некорректный ID алерта.");
      const changed = await db.update(alerts).set({ acknowledged: true }).where(eq(alerts.id, body.id)).returning({ id: alerts.id });
      if (!changed.length) throw new HttpError("Алерт не найден.", 404);
    }
    return Response.json({ ok: true });
  } catch (error) { return apiError(error); }
}
