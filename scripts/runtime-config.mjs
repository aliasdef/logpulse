const placeholder = /REPLACE_ME|REPLACE_WITH|CHANGE_ME|YOUR_PASSWORD/i;

function port(value, label) {
  const numeric = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isInteger(numeric) || numeric < 1 || numeric > 65535) {
    throw new Error(`${label}: ожидается номер порта от 1 до 65535.`);
  }
  return String(numeric);
}

export function productionEnvironment(input) {
  if (input.LOGPULSE_TEST_MODE || input.LOGPULSE_TEST_INSTANCE) throw new Error("Тестовые маркеры запрещены в production-конфигурации.");
  if (input.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw new Error("NODE_TLS_REJECT_UNAUTHORIZED=0 запрещён для production.");
  const dashboardPassword = input.DASHBOARD_PASSWORD || "";
  if (dashboardPassword.length < 12 || Buffer.byteLength(dashboardPassword, "utf8") > 1024 || !dashboardPassword.trim() || /[\x00-\x1f\x7f]/.test(dashboardPassword) || placeholder.test(dashboardPassword)) {
    throw new Error("Задайте собственный DASHBOARD_PASSWORD длиной не менее 12 символов. Docker-запуск через start.sh создаёт его автоматически.");
  }
  const user = input.DASHBOARD_USER || "admin";
  if (!user.trim() || user.length > 80 || /[:\r\n]/.test(user)) throw new Error("DASHBOARD_USER не должен содержать двоеточия и переводы строки.");

  let databaseUrl = input.DATABASE_URL;
  if (!databaseUrl) {
    const password = input.DB_PASSWORD || "";
    if (password.length < 16 || placeholder.test(password)) throw new Error("Задайте DB_PASSWORD длиной не менее 16 символов или DATABASE_URL.");
    const host = input.DB_HOST || "127.0.0.1";
    if (!/^(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])$/.test(host)) throw new Error("Некорректный DB_HOST.");
    databaseUrl = `postgresql://${encodeURIComponent(input.DB_USER || "logpulse")}:${encodeURIComponent(password)}@${host}:${port(input.DB_PORT || "5432", "DB_PORT")}/${encodeURIComponent(input.DB_NAME || "logpulse")}`;
  }
  let parsed;
  try { parsed = new URL(databaseUrl); } catch { throw new Error("DATABASE_URL должен быть корректным PostgreSQL URL."); }
  if (!["postgresql:", "postgres:"].includes(parsed.protocol) || !parsed.hostname || parsed.pathname.length < 2) {
    throw new Error("DATABASE_URL должен указывать PostgreSQL-хост и имя базы.");
  }
  let password;
  try { password = decodeURIComponent(parsed.password); } catch { throw new Error("Некорректное кодирование пароля в DATABASE_URL."); }
  if (password.length < 16 || placeholder.test(password)) throw new Error("Для production используйте отдельный пароль PostgreSQL длиной не менее 16 символов.");

  const appHost = input.APP_HOST || "127.0.0.1";
  if (!["127.0.0.1", "0.0.0.0", "::1", "::"].includes(appHost)) throw new Error("APP_HOST должен быть IP-адресом привязки: 127.0.0.1, 0.0.0.0, ::1 или ::.");
  return { ...input, DATABASE_URL: databaseUrl, DASHBOARD_USER: user, DASHBOARD_PASSWORD: dashboardPassword, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", PORT: port(input.PORT || "3000", "PORT"), APP_HOST: appHost };
}
