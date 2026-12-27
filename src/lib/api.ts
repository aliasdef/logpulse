import { adminConfigured, BASIC_CHALLENGE, validBasicAuthorization } from "./auth";

export class HttpError extends Error {
  constructor(message: string, public status = 400, public headers: Record<string, string> = {}) { super(message); }
}
export function requireAdmin(request: Pick<Request, "headers">) {
  if (!adminConfigured()) throw new HttpError("Административный доступ закрыт: настройте DASHBOARD_PASSWORD (не менее 12 символов) и перезапустите приложение.", 503);
  if (!validBasicAuthorization(request.headers.get("authorization"))) throw new HttpError("Требуется авторизация владельца панели.", 401, { "WWW-Authenticate": BASIC_CHALLENGE });
}
export function mutationGuard(request: Request) {
  requireAdmin(request);
  if (request.headers.get("x-logpulse-client") !== "dashboard") throw new HttpError("Запрос разрешён только из панели Logpulse.", 403);
}
export const MAX_JSON_BYTES = 1_048_576;
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get("content-length");
  if (length !== null && !/^\d+$/.test(length)) throw new HttpError("Некорректный Content-Length.");
  if (length !== null && Number(length) > MAX_JSON_BYTES) throw new HttpError("Размер запроса не должен превышать 1 МиБ.", 413);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") throw new HttpError("Ожидается Content-Type: application/json.", 415);
  if (!request.body) throw new HttpError("Ожидается JSON-объект.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_JSON_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new HttpError("Размер запроса не должен превышать 1 МиБ.", 413);
      }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw new HttpError("Ожидается корректный UTF-8 JSON-объект."); }
}
export function textField(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== "string") { if (!required && value === undefined) return ""; throw new HttpError(`${label}: ожидается текст.`); }
  const result = value.trim();
  if ((required && !result) || result.length > max) throw new HttpError(`${label}: от ${required ? 1 : 0} до ${max} символов.`);
  return result;
}
export function numberField(value: unknown, label: string, min: number, max: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new HttpError(`${label}: целое число от ${min} до ${max}.`);
  return value;
}
export function apiError(error: unknown): Response {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "private, no-store", ...error.headers } });
  // Log the SQLSTATE code, never the message: it may contain query parameters.
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  console.error("Logpulse API error:", error instanceof Error ? error.name : "UnknownError", typeof code === "string" ? code : "");
  return Response.json({ error: "Не удалось выполнить запрос. Попробуйте ещё раз." }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
}
