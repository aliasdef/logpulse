export async function api<T = Record<string, unknown>>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json", "x-logpulse-client": "dashboard" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), cache: "no-store" });
  const result = await response.json().catch(() => ({ error: "Сервер вернул неожиданный ответ." }));
  if (!response.ok) throw new Error(result.error || "Не удалось выполнить запрос.");
  return result as T;
}
export function downloadText(filename: string, text: string, type = "text/plain;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function copyText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const input = document.createElement("textarea"); input.value = text; input.style.position = "fixed"; input.style.opacity = "0";
  document.body.appendChild(input); input.select(); const ok = document.execCommand("copy"); input.remove();
  if (!ok) throw new Error("Не удалось скопировать. Выделите текст вручную.");
}

export function csvCell(value: string): string {
  const safe = /^[\s\u0000-\u001f\u007f]*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
