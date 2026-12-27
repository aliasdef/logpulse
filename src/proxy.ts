import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminConfigured, BASIC_CHALLENGE, validBasicAuthorization } from "@/lib/auth";

const PUBLIC_FILES = new Set(["/icon.svg", "/favicon.ico", "/agent.py", "/logpulse-agent.service", "/logpulse-wazuh.service", "/fonts/inter-latin.woff2", "/fonts/inter-cyrillic.woff2", "/fonts/OFL.txt", "/project-guide.md", "/self-hosting.md", "/wazuh-integration.md", "/open-source-guide.md"]);
const COLLECTOR_ROUTES = new Set(["/api/ingest", "/api/integrations/wazuh/ingest", "/api/collector/config"]);
function secure(response: NextResponse, privateResponse = true) {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (privateResponse) response.headers.set("Cache-Control", "private, no-store");
  return response;
}
function next(request: NextRequest, page: boolean) {
  if (!page) return secure(NextResponse.next(), !request.nextUrl.pathname.startsWith("/_next/static/"));
  const nonce = randomBytes(18).toString("base64");
  const development = process.env.NODE_ENV === "development";
  const csp = ["default-src 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`, "script-src-attr 'none'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'", `connect-src 'self'${development ? " ws: wss:" : ""}`, "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = secure(NextResponse.next({ request: { headers } }));
  response.headers.set("Content-Security-Policy", csp);
  return response;
}
// In-memory brute-force limit (single instance). Behind Caddy the last X-Forwarded-For entry is the client.
const FAILURE_LIMIT = 30, FAILURE_WINDOW_MS = 300_000;
const failures = new Map<string, { count: number; until: number }>();
function clientKey(request: NextRequest) { return request.headers.get("x-forwarded-for")?.split(",").pop()?.trim().slice(0, 64) || "unknown"; }
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith("/_next/static/") || PUBLIC_FILES.has(path) || path === "/api/health" || COLLECTOR_ROUTES.has(path)) return next(request, false);
  if (path === "/docs") return next(request, true);
  // The unconfigured root is a static setup view, never a dashboard or a database read.
  if (path === "/" && !adminConfigured()) return next(request, true);
  if (!adminConfigured()) return secure(NextResponse.json({ error: "Административный доступ закрыт до настройки DASHBOARD_PASSWORD." }, { status: 503 }));
  const authorization = request.headers.get("authorization"), key = clientKey(request), now = Date.now();
  let entry = failures.get(key);
  if (entry && entry.until <= now) { failures.delete(key); entry = undefined; }
  if (entry && entry.count >= FAILURE_LIMIT) return secure(new NextResponse("Слишком много неудачных попыток. Повторите позже.", { status: 429, headers: { "Retry-After": String(Math.ceil((entry.until - now) / 1000)), "Content-Type": "text/plain; charset=utf-8" } }));
  if (authorization && !validBasicAuthorization(authorization)) {
    if (failures.size >= 1000 && !entry) failures.delete(failures.keys().next().value!);
    failures.set(key, { count: (entry?.count || 0) + 1, until: entry?.until || now + FAILURE_WINDOW_MS });
  }
  if (!validBasicAuthorization(authorization)) return secure(new NextResponse("Требуется авторизация владельца Logpulse.", { status: 401, headers: { "WWW-Authenticate": BASIC_CHALLENGE, "Content-Type": "text/plain; charset=utf-8" } }));
  return next(request, !path.startsWith("/api/"));
}
export const config = { matcher: ["/:path*"] };
