import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { auditRelease, projectRoot } from "./check-release.mjs";

const result = await auditRelease();
if (result.findings.length) { for (const issue of result.findings) console.error(`${issue.file}:${issue.line} ${issue.kind}`); throw new Error("Release blocked by the source privacy gate."); }
const temporary = await mkdtemp(join(tmpdir(), "logpulse-release-"));
try {
  await mkdir(join(projectRoot, "dist"), { recursive: true });
  const manifest = join(temporary, "files");
  await writeFile(manifest, result.files.join("\0") + "\0", { mode: 0o600 });
  const archive = join(projectRoot, "dist/logpulse-source.tar.gz");
  execFileSync("tar", ["--create", "--gzip", "--file", archive, "--owner=0", "--group=0", "--numeric-owner", "--no-recursion", "--null", "--files-from", manifest], { cwd: projectRoot, stdio: "pipe" });
  const entries = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n").sort();
  if (JSON.stringify(entries) !== JSON.stringify(result.files)) throw new Error("Archive contents differ from the approved allowlist.");
  const digest = createHash("sha256").update(await readFile(archive)).digest("hex");
  await writeFile(join(projectRoot, "dist/logpulse-source.sha256"), `${digest}  logpulse-source.tar.gz\n`);
  console.log(`Prepared dist/logpulse-source.tar.gz (${result.files.length} allowlisted files). Runtime secrets, databases and test artifacts are excluded.`);
} finally { await rm(temporary, { recursive: true, force: true }); }
