import { readdir, readFile, lstat, access } from "node:fs/promises";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { parse } from "dotenv";

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const directories = ["src", "public", "scripts", "tests", "deploy", "drizzle", ".github", "docs"];
const rootFiles = ["README.md", "README.en.md", "LICENSE", "SECURITY.md", "CONTRIBUTING.md", "THIRD_PARTY_NOTICES.md", "package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "eslint.config.mjs", "postcss.config.mjs", "drizzle.config.ts", "Dockerfile", "compose.yaml", "start.sh", ".gitignore", ".dockerignore", ".npmrc", ".env.example", ".env.selfhost.example"];
const publicHosts = new Set(["registry.npmjs.org", "github.com", "raw.githubusercontent.com", "nextjs.org", "react.dev", "nodejs.org", "www.postgresql.org", "postgresql.org", "orm.drizzle.team", "docs.docker.com", "download.docker.com", "caddyserver.com", "documentation.wazuh.com", "wazuh.com", "api.telegram.org", "core.telegram.org", "t.me", "scripts.sil.org", "opensource.org", "lucide.dev", "www.w3.org"]);
function example(value) { return /^\$[A-Z_][A-Z0-9_]*$/.test(value) || /^\$\(openssl rand -hex \d+\)$/.test(value) || /REPLACE|CHANGE_ME|YOUR_|TOKEN_FROM|FIXTURE|PRIVATE-TEST|DO_NOT_PERSIST|\$\{|%s|…|\.\.\./i.test(value) || ["short", "wrong", "invalid", "test", "d", "x"].includes(value); }
function forbidden(path) { const name = basename(path); if ([".env.example", ".env.selfhost.example"].includes(path)) return false; return /(^|\/)(node_modules|\.next|\.git|\.artifacts|dist|release|coverage|__pycache__)(\/|$)/.test(path) || /^\.env(?:\.|$)/.test(name) || /\.(env|pem|key|p12|pfx|dump|backup|pyc|log)$/i.test(name) || /(?:spool|credentials|id_rsa|id_ed25519)(?:\.|$)/i.test(name); }
export async function releaseFiles(root = projectRoot) {
  const files = [];
  async function walk(path) {
    const info = await lstat(join(root, path));
    if (info.isSymbolicLink()) throw new Error(`Release refuses symlink: ${path}`);
    if (forbidden(path)) throw new Error(`Sensitive/generated file in release source tree: ${path}`);
    if (info.isDirectory()) { for (const entry of await readdir(join(root, path))) await walk(path + "/" + entry); }
    else if (info.isFile()) files.push(path);
  }
  for (const path of rootFiles) { await access(join(root, path)); await walk(path); }
  for (const path of directories) await walk(path);
  return files.sort();
}
export async function auditRelease(root = projectRoot) {
  const files = await releaseFiles(root), findings = [];
  const runtimeValues = new Set();
  for (const name of [".env", ".env.selfhost", "agent.env", "wazuh.env"]) {
    try { for (const [key, value] of Object.entries(parse(await readFile(join(root, name))))) if (/TOKEN|SECRET|PASSWORD|API_KEY|DATABASE_URL|DOMAIN/i.test(key) && value.length >= 8 && !/REPLACE|CHANGE_ME|YOUR_|TOKEN_FROM|\$\{|%s|…/i.test(value) && !/^(?:localhost|127\.0\.0\.1)$/.test(value)) runtimeValues.add(value); } catch { /* Runtime files are optional and never included. */ }
  }
  const report = (path, content, index, kind) => findings.push({ file: path, line: content.slice(0, index).split("\n").length, kind });
  for (const path of files) {
    if (/\.(woff2?|png|jpe?g|ico)$/i.test(path)) continue;
    const content = await readFile(join(root, path), "utf8");
    for (const secret of runtimeValues) { const index = content.indexOf(secret); if (index !== -1) report(path, content, index, "runtime value copied into source (value hidden)"); }
    const patterns = [
      ["private key material", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
      ["provider token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,}|npm_[A-Za-z0-9]{30,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[A-Z0-9]{16})\b/g],
      ["Telegram token", /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g],
      ["deployment preview host", /(?:[a-z0-9-]+\.)?(?:e2b\.app|replit\.app|repl\.co)/gi],
    ];
    for (const [kind, pattern] of patterns) for (const match of content.matchAll(pattern)) report(path, content, match.index, kind);
    for (const match of content.matchAll(/\b(?:password|api[_-]?key|token|secret|[A-Z_]*(?:PASSWORD|TOKEN|SECRET|API_KEY))["']?\s*[:=]\s*(['"])([^'"\r\n]{4,})\1/gi)) {
      if (!example(match[2]) && !/PASSWORD\s*:/i.test(match[0]) && !/^(?:string|boolean|number)$/.test(match[2])) report(path, content, match.index, "credential-like literal; review without printing its value");
    }
    if (path === ".npmrc" && /(?:_authToken|_password|_auth)\s*=/.test(content)) report(path, content, 0, "npm authentication configuration");
    if (path !== "package-lock.json") for (const match of content.matchAll(/https?:\/\/([^\s/<>"'`]+)/g)) {
      if (example(match[1]) || /IP_|ВАШ|СЕРВЕР/i.test(match[1])) continue;
      let host; try { host = new URL(match[0]).hostname; } catch { continue; }
      if (host.includes("$") || host.includes("{")) continue;
      if (!publicHosts.has(host) && !/^(?:localhost|127\.0\.0\.1|\[::1\]|(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid))$/i.test(host)) report(path, content, match.index, "non-example/non-allowlisted host (value hidden)");
    }
  }
  for (const path of [".env.example", ".env.selfhost.example"]) {
    const values = parse(await readFile(join(root, path)));
    for (const [key, value] of Object.entries(values)) {
      if (/TOKEN|SECRET|PASSWORD|API_KEY/i.test(key) && value && !/^(?:REPLACE_|YOUR_|TOKEN_FROM_)/.test(value)) findings.push({ file: path, line: 1, kind: "env template contains a non-placeholder credential" });
      if (key === "DATABASE_URL") { try { const url = new URL(value); if (url.password && !/^REPLACE_/.test(decodeURIComponent(url.password))) findings.push({ file: path, line: 1, kind: "env template contains a non-placeholder database password" }); if (!["localhost", "127.0.0.1", "[::1]", "db"].includes(url.hostname) && !url.hostname.endsWith(".example")) findings.push({ file: path, line: 1, kind: "env template contains a deployment database host" }); } catch { findings.push({ file: path, line: 1, kind: "invalid template database URL" }); } }
    }
  }
  const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
  for (const value of Object.values(lock.packages || {})) if (value.resolved?.startsWith("http")) { const url = new URL(value.resolved); if (url.hostname !== "registry.npmjs.org" || url.username || url.password) findings.push({ file: "package-lock.json", line: 1, kind: "non-public or credential-bearing dependency registry" }); }
  let historyAvailable = false;
  try { const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); historyAvailable = true; for (const path of tracked.split("\0").filter(Boolean)) if (forbidden(path)) findings.push({ file: path, line: 1, kind: "sensitive/generated file tracked by Git" }); } catch { /* The exported workspace may not have Git history. */ }
  return { files, findings, historyAvailable };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const result = await auditRelease(); for (const issue of result.findings) console.error(`${issue.file}:${issue.line} ${issue.kind}`); console.log(`Release scan: ${result.files.length} files; ${result.findings.length} findings; Git metadata ${result.historyAvailable ? "present" : "not available"}. Values are not printed.`); if (result.findings.length) process.exitCode = 1; }
  catch (error) { console.error(error instanceof Error ? error.message : "Release scan failed"); process.exitCode = 1; }
}
