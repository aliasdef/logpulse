#!/usr/bin/env bash
set +x
set -Eeuo pipefail
cd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"

if [[ $# -gt 1 || (${1:-} != "" && ${1:-} != "--configure") ]]; then
  printf 'Использование: bash start.sh [--configure]\n' >&2
  exit 1
fi

config_file=".env.selfhost"
if [[ -L "$config_file" || (-e "$config_file" && ! -f "$config_file") ]]; then
  printf 'Небезопасный файл окружения: требуется обычный файл, не ссылка или каталог.\n' >&2
  exit 1
fi
if [[ ! -e "$config_file" ]]; then
  if ! command -v openssl >/dev/null 2>&1; then
    printf 'Нужен openssl для создания случайных паролей. Установите его и повторите запуск.\n' >&2
    exit 1
  fi
  umask 077
  db_password="$(openssl rand -hex 32)"
  dashboard_password="$(openssl rand -hex 16)"
  admin_password="$(openssl rand -hex 32)"
  (
    set -o noclobber
    cat > "$config_file" <<EOF
# Создано Logpulse. Не публикуйте и не добавляйте этот файл в Git.
# После первого запуска НЕ меняйте POSTGRES_PASSWORD без смены пароля в самой БД.
POSTGRES_PASSWORD=${db_password}
POSTGRES_ADMIN_PASSWORD=${admin_password}
DASHBOARD_USER=admin
DASHBOARD_PASSWORD=${dashboard_password}
APP_PORT=3000

# Для публичного HTTPS укажите домен без https:// и завершающего слеша.
# DNS должен указывать на VPS; TCP 80/443 должны быть свободны и открыты.
LOGPULSE_DOMAIN=

# Необязательно: добавьте токен BotFather и Chat ID, затем снова запустите start.sh.
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
EOF
  )
  unset db_password dashboard_password admin_password
  printf 'Создан %s с правами 600. Пароль панели — значение DASHBOARD_PASSWORD в этом файле.\n' "$config_file"
else
  printf 'Используется существующий %s. Пароли и база не перезаписываются.\n' "$config_file"
fi

if ! grep -q '^POSTGRES_ADMIN_PASSWORD=' "$config_file"; then
  command -v openssl >/dev/null 2>&1 || { printf 'Нужен openssl.\n' >&2; exit 1; }
  umask 077
  printf '\nPOSTGRES_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 32)" >> "$config_file"
  printf 'Добавлен отдельный пароль администратора БД. Старый POSTGRES_PASSWORD не изменён. Для старого volume прочитайте раздел перехода ролей в public/open-source-guide.md.\n'
fi
chmod 600 "$config_file"
if [[ ! -r "$config_file" ]]; then
  printf 'Нет прав чтения .env.selfhost. Используйте владельца файла или согласованный запуск через sudo.\n' >&2
  exit 1
fi

if [[ ${1:-} == "--configure" ]]; then
  printf 'Откройте .env.selfhost, при необходимости укажите домен и Telegram. Затем выполните: bash start.sh\n'
  exit 0
fi

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  printf '\nУстановите Docker Engine с Compose v2: https://docs.docker.com/engine/install/\nДля Windows/macOS используйте Docker Desktop. Инструкция: public/self-hosting.md\n' >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  printf 'Нет доступа к Docker Engine. Запустите Docker и проверьте права текущего пользователя.\n' >&2
  exit 1
fi

read_value() {
  awk -F= -v key="$1" '$1 == key { sub(/^[^=]*=/, ""); sub(/\r$/, ""); print; exit }' "$config_file"
}
for key in POSTGRES_PASSWORD POSTGRES_ADMIN_PASSWORD DASHBOARD_PASSWORD; do
  value="$(read_value "$key")"
  value="${value%\"}"; value="${value#\"}"
  value="${value%\'}"; value="${value#\'}"
  minimum=16; [[ "$key" == "DASHBOARD_PASSWORD" ]] && minimum=12
  upper="$(printf '%s' "$value" | tr '[:lower:]' '[:upper:]')"
  if (( ${#value} < minimum )) || [[ "$upper" == *REPLACE_* || "$upper" == *CHANGE_ME* || "$upper" == *YOUR_PASSWORD* ]]; then
    printf 'Заполните %s собственным значением достаточной длины. Секрет не выводится.\n' "$key" >&2
    exit 1
  fi
  unset value upper
done
domain="$(read_value LOGPULSE_DOMAIN)"
domain="${domain%\"}"; domain="${domain#\"}"
domain="${domain%\'}"; domain="${domain#\'}"
port="$(read_value APP_PORT)"; port="${port:-3000}"
if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || (( 10#$port < 1 || 10#$port > 65535 )); then
  printf 'APP_PORT должен быть числом от 1 до 65535.\n' >&2
  exit 1
fi
compose=(docker compose --env-file "$config_file" -f compose.yaml)
if [[ -n "$domain" ]]; then
  if [[ ! "$domain" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$ || "$domain" != *.* ]]; then
    printf 'LOGPULSE_DOMAIN должен содержать только домен, например logs.example.com, без протокола и пути.\n' >&2
    exit 1
  fi
  compose+=(--profile https)
fi

"${compose[@]}" config --quiet
printf '\nСобираем Logpulse и запускаем PostgreSQL. Первый запуск может занять несколько минут…\n'
"${compose[@]}" up --detach --build --wait --wait-timeout 180

printf '\nLogpulse запущен.\n'
if [[ -n "$domain" ]]; then
  printf 'Панель: https://%s\n' "$domain"
else
  printf 'Панель: http://localhost:%s (доступна только на машине, где запущен Docker).\n' "$port"
  printf 'Для VPS без домена используйте SSH-туннель с компьютера: см. public/self-hosting.md.\n'
fi
printf 'Логин: значение DASHBOARD_USER из .env.selfhost (по умолчанию admin).\nПароль: значение DASHBOARD_PASSWORD из .env.selfhost.\nПосле входа нажмите «Добавить сервер» и установите агент НА ХОСТЕ VPS, не внутри контейнера панели.\n'
