import { createHash, timingSafeEqual } from "node:crypto";

export interface AdminCredentials { username: string; password: string }
export function adminCredentials(env: Record<string, string | undefined> = process.env): AdminCredentials | null {
  const password = env.DASHBOARD_PASSWORD || "";
  const username = env.DASHBOARD_USER || "admin";
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 1024 || !password.trim() || /[\x00-\x1f\x7f]/.test(password) || /REPLACE_ME|REPLACE_WITH|CHANGE_ME|YOUR_PASSWORD/i.test(password)) return null;
  if (!username.trim() || username.length > 80 || /[:\r\n]/.test(username)) return null;
  return { username, password };
}
export function adminConfigured(): boolean { return adminCredentials() !== null; }
export function validBasicAuthorization(header: string | null, credentials: AdminCredentials | null = adminCredentials()): boolean {
  if (!credentials || !header || header.length > 4096) return false;
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) return false;
  try {
    const bytes = Buffer.from(match[1], "base64");
    if (bytes.toString("base64") !== match[1]) return false;
    const supplied = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const expected = `${credentials.username}:${credentials.password}`;
    return timingSafeEqual(createHash("sha256").update(supplied).digest(), createHash("sha256").update(expected).digest());
  } catch { return false; }
}
export function collectorBearer(header: string | null): string | null {
  if (!header || header.length > 128) return null;
  const match = /^Bearer +([^\s]+)$/i.exec(header);
  return match && /^[a-f0-9]{64}$/.test(match[1]) ? match[1] : null;
}
export const BASIC_CHALLENGE = 'Basic realm="Logpulse", charset="UTF-8"';
