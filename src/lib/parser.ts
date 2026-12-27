import { HttpError } from "./api";
import { uuidPattern } from "./data";
import type { Level } from "./types";

import { dbText, redact } from "./redaction";
export { redact } from "./redaction";
function inferLevel(raw: string): Level {
  if (/\b(error|err|fatal|critical|crit|emerg|panic|failed|denied|refused)\b|out of memory|no space left/i.test(raw)) return "ERROR";
  if (/\b(warn|warning|alert)\b|exceeded|timed out/i.test(raw)) return "WARN";
  if (/\b(debug|trace)\b/i.test(raw)) return "DEBUG";
  return "INFO";
}
export function parseEvent(value: unknown, now: Date) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError("Каждое событие должно быть объектом.");
  const event = value as Record<string, unknown>;
  if (typeof event.message !== "string") throw new HttpError("Сообщение: ожидается текст.");
  let message = dbText(event.message.trim(), 16000);
  let source = typeof event.source === "string" ? dbText(event.source.trim(), 80) : "system";
  let levelHint = typeof event.level === "string" ? event.level : "";
  let timeHint = event.timestamp;
  try {
    const parsed = JSON.parse(message);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (typeof parsed.message === "string" || typeof parsed.msg === "string") message = dbText(String(parsed.message ?? parsed.msg), 16000);
      if (!levelHint) levelHint = String(parsed.level ?? parsed.severity ?? "");
      if (!event.source) source = dbText(String(parsed.service ?? parsed.logger ?? "app"), 80);
      if (!timeHint) timeHint = parsed.timestamp ?? parsed.time;
    }
  } catch { /* Plain text and syslog lines are supported. */ }
  if (["system", "auth", "auth.log", "syslog"].includes(source)) {
    const match = message.match(/\b(sshd|nginx|systemd|postgres|kernel)(?:\[\d+\])?[:\s]/i);
    if (match) source = match[1].toLowerCase();
  }
  const upper = levelHint.toUpperCase();
  const level: Level = ["INFO", "WARN", "ERROR", "DEBUG"].includes(upper) ? upper as Level : inferLevel(levelHint || message);
  const timestamp = timeHint ? new Date(String(timeHint)) : now;
  if (!Number.isFinite(timestamp.getTime())) throw new HttpError("Некорректное время события.");
  if (typeof event.id !== "undefined" && (typeof event.id !== "string" || !uuidPattern.test(event.id))) throw new HttpError("ID события должен быть UUID.");
  // A fast agent clock must not cost data: future times are clamped to the server time below.
  const stored = dbText(redact(message), 8000);
  if (!stored.trim()) throw new HttpError("Сообщение пустое.");
  return { ...(typeof event.id === "string" ? { id: event.id } : {}), timestamp: new Date(Math.min(timestamp.getTime(), now.getTime())), source: source || "system", level, message: stored };
}
