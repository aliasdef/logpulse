export async function isolatedTestTarget() {
  const instance = process.env.LOGPULSE_TEST_INSTANCE || "";
  if (process.env.LOGPULSE_TEST_MODE !== "isolated" || !/^[a-f0-9]{32}$/.test(instance)) throw new Error("Refusing tests outside an isolated session. Run node scripts/test-suite.mjs.");
  const base = process.env.TEST_BASE_URL || "";
  let url; try { url = new URL(base); } catch { throw new Error("Missing isolated TEST_BASE_URL."); }
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash) throw new Error("Tests require an explicitly scoped loopback server.");
  const response = await fetch(new URL("/api/health", url), { signal: AbortSignal.timeout(10000) });
  const health = await response.json();
  if (!response.ok || health.testInstance !== instance) throw new Error("Test target is not the isolated test database. No mutating tests were started.");
  return { base: url.origin, instance };
}
