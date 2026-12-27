const SECRET_KEY = /(?:authorization|cookie|password|passwd|pwd|secret|api[_-]?key|token|private[_-]?key|secret[_-]?(?:access[_-]?)?key)$/i;

/** Makes text safe for PostgreSQL text/jsonb: no NUL bytes, no unpaired surrogates. */
export function dbText(value: string, max = Infinity): string {
  return value.replaceAll("\u0000", "").slice(0, max).toWellFormed();
}

// All repetitions before a literal are bounded so that long lines cannot cause quadratic backtracking.
function redactText(message: string): string {
  return message
    .replace(/((?:["']?)(?:authorization|proxy-authorization)(?:["']?)\s*[:=]\s*["']?(?:Bearer|Basic|Token|ApiKey|Digest)\s+)[^\s,"';&}\]]+/gi, "$1[REDACTED]")
    .replace(/(\b(?:set-)?cookie\s*:[ \t]*)[^\r\n"']+/gi, "$1[REDACTED]")
    .replace(/\b(Bearer[ \t]+)[A-Za-z0-9._~+\/-]{16,}=*/gi, "$1[REDACTED]")
    .replace(/((?:["']?)(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|client[_-]?secret|private[_-]?key|secret[_-]?(?:access[_-]?)?key)(?:["']?)\s*[=:]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,"';&}\]]+)/gi, (_match, prefix: string, value: string) => `${prefix}${value.startsWith('"') ? '"[REDACTED]"' : value.startsWith("'") ? "'[REDACTED]'" : "[REDACTED]"}`)
    .replace(/(--(?:password|passwd|secret|token|api-key)[ \t]+)[^\s"']+/gi, "$1[REDACTED]")
    .replace(/([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:@\/]{0,256}:)[^\s@\/]{1,512}@/gi, "$1[REDACTED]@")
    .replace(/\b(?:bot)?\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[REDACTED]");
}
function scrub(value: unknown, depth: number): unknown {
  if (depth > 16) return "[TRUNCATED]";
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(item => scrub(item, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, SECRET_KEY.test(key) ? "[REDACTED]" : scrub(child, depth + 1)]));
  return value;
}
export function redact(input: string): string {
  const message = dbText(input);
  try {
    const value: unknown = JSON.parse(message);
    if (value && typeof value === "object") return JSON.stringify(scrub(value, 0));
  } catch { /* Ordinary text follows the same bounded, fixed-pattern masking rules. */ }
  return redactText(message);
}
