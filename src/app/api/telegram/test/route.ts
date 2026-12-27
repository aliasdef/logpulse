import { apiError, HttpError, mutationGuard } from "@/lib/api";
import { sendTelegram } from "@/lib/telegram";
export const dynamic = "force-dynamic";
let lastTest = 0;
export async function POST(request: Request) {
  try {
    mutationGuard(request);
    if (Date.now() - lastTest < 5000) throw new HttpError("Подождите 5 секунд перед повторной проверкой.", 429);
    lastTest = Date.now();
    const result = await sendTelegram("🟢 Logpulse · тестовое уведомление\n\nСвязь установлена. Алерты с ваших серверов будут приходить в этот чат.\n\n" + new Date().toISOString());
    if (!result.ok) throw new HttpError(result.error || "Ошибка отправки.", result.skipped ? 400 : 502);
    return Response.json({ ok: true });
  } catch (error) { return apiError(error); }
}
