import "dotenv/config";
import { isolatedTestTarget } from "./test-context.mjs";
import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { documentationSections, headingId } from "../src/lib/documentation.ts";

const root = resolve(import.meta.dirname, "..");
const markdown = await readFile(join(root, "public/project-guide.md"), "utf8");
const sections = documentationSections(markdown);
assert.ok(sections.length >= 20, "The guide must contain all twenty main sections.");
assert.equal(new Set(sections.map(s => s.id)).size, sections.length, "Main heading IDs must be unique.");
assert.equal((markdown.match(/^```/gm) || []).length % 2, 0, "Code fences must be balanced.");
assert.equal(headingId("12. Что изменить и в каком файле"), "12-что-изменить-и-в-каком-файле");
assert.deepEqual(documentationSections("## Первая глава\n```text\n## Не раздел\n```\n## Вторая глава"), [{ id: "первая-глава", title: "Первая глава" }, { id: "вторая-глава", title: "Вторая глава" }]);
assert.ok(markdown.length > 30000, "The complete project guide must not be replaced by a short placeholder.");

const expectedFiles = [
  "README.md", "package.json", "next.config.ts", "tsconfig.json", "eslint.config.mjs", "postcss.config.mjs",
  "Dockerfile", "compose.yaml", "start.sh", "drizzle.config.ts", ".env.example", ".env.selfhost.example", ".gitignore", ".dockerignore",
  "deploy/Caddyfile", "scripts/runtime-config.mjs", "scripts/start-production.mjs", "drizzle/0000_initial.sql", "drizzle/meta/_journal.json", "drizzle/meta/0000_snapshot.json",
  "src/app/layout.tsx", "src/app/page.tsx", "src/app/globals.css", "src/app/icon.svg", "src/app/docs/page.tsx", "src/app/docs/docs.module.css", "src/proxy.ts",
  "src/components/dashboard.tsx", "src/components/docs-code-block.tsx", "src/components/monitoring.tsx", "src/components/activity-chart.tsx", "src/components/screens.tsx", "src/components/forms.tsx", "src/components/overlays.tsx", "src/components/ui.tsx",
  "src/db/index.ts", "src/db/schema.ts", "src/lib/api.ts", "src/lib/client.ts", "src/lib/data.ts", "src/lib/demo.ts", "src/lib/parser.ts", "src/lib/telegram.ts", "src/lib/types.ts", "src/lib/documentation.ts",
  "public/agent.py", "public/logpulse-agent.service", "public/self-hosting.md", "public/project-guide.md", "public/fonts/inter-latin.woff2", "public/fonts/inter-cyrillic.woff2", "public/fonts/OFL.txt",
  "tests/smoke.mjs", "tests/deployment.mjs", "tests/docs.mjs",
];
for (const path of expectedFiles) await access(join(root, path));

async function routes(directory, parts = []) {
  const result = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (item.isDirectory()) result.push(...await routes(join(directory, item.name), [...parts, item.name]));
    else if (item.name === "route.ts") {
      const source = await readFile(join(directory, item.name), "utf8");
      for (const match of source.matchAll(/export\s+async\s+function\s+(GET|POST|PATCH|DELETE|PUT)\b/g)) result.push(`${match[1]} /api/${parts.join("/")}`);
    }
  }
  return result;
}
const operations = await routes(join(root, "src/app/api"));
for (const operation of operations) assert.ok(markdown.includes(`\`${operation}\``), `Missing API operation in the guide: ${operation}`);
console.log(`PASS: ${sections.length} sections, unique anchors, complete source map and ${operations.length} documented API operations`);

const { base } = await isolatedTestTarget();
const headers = process.env.DASHBOARD_PASSWORD ? { Authorization: "Basic " + Buffer.from(`${process.env.DASHBOARD_USER || "admin"}:${process.env.DASHBOARD_PASSWORD}`).toString("base64") } : {};
const page = await fetch(`${base}/docs`, { headers, signal: AbortSignal.timeout(30000) });
assert.equal(page.status, 200, "The documentation page must respond successfully.");
const html = await page.text();
assert.ok(html.includes("Документация проекта"));
for (const section of sections) assert.ok(html.includes(`id="${section.id}"`), `Missing rendered heading: ${section.title}`);
assert.ok(html.includes('href="/project-guide.md"'));
assert.ok(html.includes('href="/#overview"'));
assert.ok(html.includes("Скопировать фрагмент"));
for (const match of html.matchAll(/href="#([^\"]+)"/g)) assert.ok(html.includes(`id="${match[1]}"`), `Broken page anchor: ${match[1]}`);
const download = await fetch(`${base}/project-guide.md`, { headers, signal: AbortSignal.timeout(10000) });
assert.equal(download.status, 200);
assert.equal(await download.text(), markdown);
const setup = await fetch(`${base}/self-hosting.md`, { headers, signal: AbortSignal.timeout(10000) });
assert.equal(setup.status, 200);
console.log("PASS: rendered guide, all table-of-contents links, download, deployment guide and navigation");
console.log("ALL DOCUMENTATION TESTS PASSED");
