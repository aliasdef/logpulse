import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { productionEnvironment } from "./runtime-config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
config({ path: resolve(root, ".env"), quiet: true });

let environment;
try { environment = productionEnvironment(process.env); }
catch (error) { console.error(error instanceof Error ? error.message : "Ошибка конфигурации."); process.exit(1); }
if (process.argv.includes("--check")) {
  console.log("Production-конфигурация корректна. Секреты не выводятся.");
  process.exit(0);
}
if (process.argv.length > 2) { console.error("Использование: node scripts/start-production.mjs [--check]"); process.exit(1); }

let child;
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => { stopping = true; if (child) child.kill(signal); });
}
function run(args) {
  return new Promise((resolveExit, reject) => {
    child = spawn(process.execPath, args, { cwd: root, env: environment, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => { child = undefined; resolveExit(signal && stopping ? 0 : code ?? 1); });
  });
}
try {
  const roleCheck = "import {db,pool} from './src/db/index.ts';import {sql} from 'drizzle-orm';try{const r=await db.execute(sql`select rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls from pg_roles where rolname=current_user`);if(!r.rows[0]||Object.values(r.rows[0]).some(Boolean))throw new Error('Application database role must not have administrative privileges; see public/open-source-guide.md');}finally{await pool.end();}";
  const roleStatus = await run(["--input-type=module", "-e", roleCheck]);
  if (stopping) process.exit(0);
  if (roleStatus !== 0) { console.error("Запуск закрыт: проверьте права роли PostgreSQL и инструкцию перехода старого volume."); process.exit(roleStatus); }
  console.log("Logpulse: применяем только новые миграции базы данных…");
  const result = await run(["node_modules/drizzle-kit/bin.cjs", "migrate", "--config=drizzle.config.ts"]);
  if (stopping) process.exit(0);
  if (result !== 0) {
    console.error("Миграция не завершена. Панель не запущена. Проверьте настройки БД и инструкцию для существующей базы в public/self-hosting.md.");
    process.exit(result);
  }
  console.log("Logpulse: запускаем production-сервер…");
  const exit = await run(["node_modules/next/dist/bin/next", "start", "--hostname", environment.APP_HOST, "--port", environment.PORT]);
  process.exit(exit);
} catch {
  console.error("Не удалось запустить дочерний процесс. Проверьте npm-зависимости, сборку и права пользователя.");
  process.exit(1);
}
