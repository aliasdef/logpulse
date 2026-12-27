import { createHash, randomBytes } from "node:crypto";
import { db } from "@/db";
import { servers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { apiError, HttpError, mutationGuard, readJson, textField } from "@/lib/api";
import { ensureDefaults, uuidPattern } from "@/lib/data";
import { defaultCollectionPolicy } from "@/lib/collection";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    mutationGuard(request); await ensureDefaults();
    const body = await readJson(request);
    const name = textField(body.name, "Название", 60), host = textField(body.host, "Адрес сервера", 200);
    if (!/^[a-zA-Z0-9._:\[\]-]+$/.test(host)) throw new HttpError("Укажите IP-адрес или доменное имя без протокола.");
    const environment = textField(body.environment || "production", "Окружение", 30);
    if (!["production", "staging", "development"].includes(environment)) throw new HttpError("Неизвестное окружение.");
    const kind = body.kind ?? "logs";
    if (kind !== "logs" && kind !== "wazuh") throw new HttpError("Тип подключения: logs или wazuh.");
    if (body.profile !== undefined && body.profile !== "operations" && body.profile !== "legacy") throw new HttpError("Неизвестный профиль сбора.");
    const token = randomBytes(32).toString("hex");
    const [server] = await db.insert(servers).values({ name, host, environment, kind, collectionPolicy: defaultCollectionPolicy(kind, body.profile === "operations"), tokenHash: createHash("sha256").update(token).digest("hex") }).returning({ id: servers.id, name: servers.name, host: servers.host, environment: servers.environment, kind: servers.kind });
    return Response.json({ server, token }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
export async function DELETE(request: Request) {
  try {
    mutationGuard(request); const body = await readJson(request);
    if (typeof body.id !== "string" || !uuidPattern.test(body.id)) throw new HttpError("Некорректный ID сервера.");
    const deleted = await db.delete(servers).where(eq(servers.id, body.id)).returning({ id: servers.id });
    if (!deleted.length) throw new HttpError("Сервер не найден.", 404);
    return Response.json({ ok: true });
  } catch (error) { return apiError(error); }
}
