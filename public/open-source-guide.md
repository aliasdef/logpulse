# LogPulse: дополнение по безопасной установке и публикации

Это дополнение к существующим инструкциям, а не их замена. Основные документы: [установка](./self-hosting.md), [структура проекта](./project-guide.md), [Wazuh 4.x](./wazuh-integration.md). Отчёт аудита находится в `AUDIT_REPORT.md` в корне исходников.

## Что изменилось после аудита

- Без корректного `DASHBOARD_PASSWORD` административный API закрыт. Корневая страница показывает только настройку, без загрузки логов/настроек из PostgreSQL. Прежнее описание открытого локального режима относится к старым версиям.
- HTTP Basic проверяется и в proxy, и в административных обработчиках. `x-logpulse-client` — дополнительный заголовок, не замена авторизации.
- Collector API требует именно `Bearer` и правильный тип коннектора. Формат проверяется до SQL; действительность и отзыв токена — одним поиском его отпечатка, до бизнес-операций.
- JSON ограничен 1 МиБ **в байтах во время чтения**, включая запросы без Content-Length. Требуется Content-Type application/json.
- Новые Docker volumes используют отдельного администратора PostgreSQL и обычную роль приложения. Production-скрипт отказывается запускаться с административными правами БД.
- Spool сохраняется атомарно с 0600, проверкой владельца/типа файла и блокировкой второго писателя. Ссылки для spool запрещены; ссылки на логи разрешены только внутри выбранного каталога.
- HTTPS проверяет цепочку сертификата и имя узла; redirects коллектора запрещены. Маскирование JSON дополнено, но не заменяет защиту исходных журналов.
- HTML использует CSP с nonce, поэтому страницы рендерятся динамически и не должны кешироваться CDN. Разрешение inline CSS нужно текущему интерфейсу; inline JavaScript без nonce не разрешён.

## 1. Чистый Ubuntu/Debian: официальный Docker APT

Команды ниже предназначены для **чистого** Ubuntu или Debian с sudo. На существующем сервере сначала проверь работающие контейнеры, старые APT sources и резервные копии. Не удаляй пакеты/volumes вслепую.

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
sudo install -m 0755 -d /etc/apt/keyrings
. /etc/os-release
case "$ID" in ubuntu|debian) ;; *) echo 'Нужен Ubuntu или Debian'; exit 1 ;; esac
DOCKER_CODENAME="${UBUNTU_CODENAME:-$VERSION_CODENAME}"
sudo curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources > /dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/$ID
Suites: $DOCKER_CODENAME
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
```

Это scoped Signed-By keyring, а не устаревший apt-key и не curl | sh. Если уже есть `docker.list`, не создавай дублирующую конфигурацию без проверки. Членство в группе docker фактически даёт административный доступ; не выдавай его посторонним.

Источники: [Docker Ubuntu](https://docs.docker.com/engine/install/ubuntu/) и [Docker Debian](https://docs.docker.com/engine/install/debian/).

## 2. Клонирование и первая настройка

URL репозитория вводится владельцем. Не вставляй токен или пароль в URL клонирования.

```bash
read -r -p 'URL вашего репозитория: ' REPO_URL
git clone -- "$REPO_URL" logpulse
cd logpulse
bash start.sh --configure
```

Открой `.env.selfhost` и заполни только нужные параметры. Файл должен иметь права 600. Если Docker доступен только через sudo, используй согласованный запуск `sudo bash start.sh`; файл, созданный root, нужно редактировать через sudo. Не меняй владельца секретного файла на постороннего пользователя.

| Параметр | Что вписывать |
| --- | --- |
| `POSTGRES_PASSWORD` | Пароль прикладной роли logpulse; генерируется скриптом |
| `POSTGRES_ADMIN_PASSWORD` | Отдельный пароль logpulse_admin; не передаётся контейнеру приложения |
| `DASHBOARD_USER` | Логин HTTP Basic; по умолчанию admin |
| `DASHBOARD_PASSWORD` | Собственный пароль, минимум 12 символов; скрипт создаёт случайный |
| `APP_PORT` | Локальный порт хоста; по умолчанию 3000 |
| `LOGPULSE_DOMAIN` | Собственный домен без протокола/пути; пусто для localhost и SSH-туннеля |
| `TELEGRAM_BOT_TOKEN` | Токен своего бота; можно оставить пустым |
| `TELEGRAM_CHAT_ID` | Необязательный начальный Chat ID; сохранённое значение UI имеет приоритет |

```bash
bash start.sh
```

PostgreSQL не публикует порт на хосте. Приложение привязано к 127.0.0.1 даже при включённом домене; внешний доступ обеспечивает Caddy через 80/443. Без домена используй SSH-туннель из основной инструкции. Не публикуй 3000 на 0.0.0.0 ради удобства.

## 3. Старый PostgreSQL volume: переход ролей

Новый init-скрипт работает **только на пустом volume**. Добавление POSTGRES_ADMIN_PASSWORD не меняет существующие роли и пароли. Приложение теперь проверяет, что его роль не SUPERUSER, CREATEDB, CREATEROLE, REPLICATION или BYPASSRLS.

Для старой установки, где logpulse ещё суперпользователь:

1. Сделай резервную копию базы и `.env.selfhost` по основной инструкции.
2. Сохрани прежний POSTGRES_PASSWORD, обнови код и выполни `bash start.sh --configure`. Скрипт добавит только новый административный пароль, если параметра ещё нет.
3. Обнови только контейнер базы, чтобы он получил новое окружение:

```bash
docker compose --env-file .env.selfhost up -d db
```

4. Проверь роли. Если logpulse_admin уже существует или твоя установка отличается от стандартной — остановись и согласуй переход с администратором БД. Для стандартного старого volume выполни **один раз**:

```bash
docker compose --env-file .env.selfhost exec -T db sh -c 'export PGPASSWORD="$LOGPULSE_APP_PASSWORD"; exec psql -v ON_ERROR_STOP=1 -U logpulse -d logpulse' < deploy/postgres-upgrade-role.sql
```

5. Запусти `bash start.sh` и проверь healthcheck. Команда не удаляет таблицы и не меняет прикладной пароль. Не запускай upgrade SQL на новом volume: там администратор уже создан.

Для нативного PostgreSQL создай отдельную прикладную роль с нужными правами на свою базу, без глобальных административных привилегий. Не используй postgres в DATABASE_URL приложения.

## 4. Ручной агент и sudo -E

Предпочтителен непривилегированный пользователь systemd с точечными правами чтения. Для разовой диагностики защищённых журналов нужны сохранённые переменные окружения: обычный sudo может их удалить.

```bash
read -r -p 'Адрес панели: ' LOGPULSE_URL
read -r -s -p 'Токен коннектора: ' LOGPULSE_TOKEN
printf '\n'
export LOGPULSE_URL LOGPULSE_TOKEN
export LOGPULSE_MODE=wazuh
export LOGPULSE_FILES=/var/ossec/logs/alerts/alerts.json
export LOGPULSE_SPOOL=/var/lib/logpulse-manual/spool.json
sudo -E python3 /opt/logpulse/agent.py
```

`sudo -E` выполняй только из доверенной оболочки: он сохраняет не только переменные агента. Более узкий вариант — `sudo --preserve-env=LOGPULSE_URL,LOGPULSE_TOKEN,LOGPULSE_MODE,LOGPULSE_FILES,LOGPULSE_SPOOL,LOGPULSE_FROM_START python3 /opt/logpulse/agent.py`.

Не запускай ручной агент параллельно службе с той же очередью. Не используй путь spool другого владельца или общий writable-каталог вроде `/tmp/spool.json`. Токен не передаётся аргументом CLI и не печатается агентом.

## 5. Агент v2: уточнения безопасности

Параметры агента прежние: LOGPULSE_URL, LOGPULSE_TOKEN, LOGPULSE_MODE, LOGPULSE_FILES, LOGPULSE_SPOOL, LOGPULSE_FROM_START. Теперь пути файлов должны быть абсолютными, максимум 100 файлов; это POSIX/Linux-коллектор.

- `logpulse-agent.service`: User logpulse, Group adm, режим logs, `/etc/logpulse/agent.env`, `/var/lib/logpulse/spool.json`.
- `logpulse-wazuh.service`: отдельные User/Group logpulse-wazuh, режим wazuh, `/etc/logpulse/wazuh.env`, `/var/lib/logpulse-wazuh/spool.json`.
- Оба unit используют NoNewPrivileges, ProtectSystem=strict, ProtectHome, PrivateTmp/PrivateDevices и UMask 0077. systemd читает root-owned EnvironmentFile до смены пользователя.
- При изменении unit выполняется daemon-reload; при изменении env/агента — restart соответствующей службы. Права на логи зависят от дистрибутива и ротации.
- Если alerts.json является ссылкой на датированный файл, цель должна оставаться внутри каталога alerts. Нужен проход по каталогу года/месяца и чтение целевого файла. Default ACL с одним r-- не даёт проход по новым каталогам: проверь наследование r-x на каталогах и эффективное r-- на обычных JSON-файлах после ротации.
- Spool нельзя делать ссылкой или разделять между процессами. Existing 0644-owned spool ограничивается до 0600 перед чтением; небезопасные владельцы, hardlinks, group/world-write и ссылки отклоняются.
- Ротация с промежутком между rename и новым файлом и финальная строка без newline проверены. Copytruncate, который успел обнулить и заново вырастить файл между опросами, и удаление непрочитанных архивов не дают универсальной гарантии отсутствия потерь.
- Нельзя отключать проверку TLS. Для корпоративного CA устанавливай доверенный CA штатным способом, а не используй небезопасные SSL-флаги. NODE_TLS_REJECT_UNAUTHORIZED=0 запрещён для production и Telegram.

## 6. Изолированная проверка

Нужны Node.js 22.18+, Python 3.9+, OpenSSL, локальный тестовый PostgreSQL и Chromium:

```bash
npm ci
npx playwright install --with-deps chromium
npm run lint
npx next typegen
npm exec tsc -- --noEmit --pretty false --noUnusedLocals --noUnusedParameters
npm run build
node scripts/test-suite.mjs
```

Runner использует DATABASE_URL или отдельный TEST_ADMIN_DATABASE_URL **локального** PostgreSQL только для создания временной БД/роли. Не используй production-кластер для тестов. Прикладная тестовая роль не имеет глобальных административных прав.

Он создаёт два loopback-сервера: с авторизацией и без настроенного пароля, запускает все проверки, проверяет очистку записей и удаляет свои процессы, БД и роль в finally. Telegram credentials очищаются. TEST_BASE_URL, UNCONFIGURED_TEST_BASE_URL, LOGPULSE_TEST_MODE и LOGPULSE_TEST_INSTANCE создаются runner-ом, не нужны в production и не отключают никакую авторизацию. Healthcheck выдаёт маркер только при совпадении реально подключённой временной БД.

Мутирующие tests/smoke.mjs и tests/wazuh.mjs отказываются работать без этого подтверждения. `python3 tests/collector-policy.py` поддерживает самостоятельный запуск; JSON через stdin остаётся доступен для сравнения Python/API.

## 7. Публикация без секретов

Подготовлены MIT LICENSE, SECURITY.md, CONTRIBUTING.md и THIRD_PARTY_NOTICES.md. Перед публикацией подтверди право лицензировать собственный код, сохрани OFL-лицензию Inter и включи private vulnerability reporting на хостинге репозитория.

```bash
npm audit
node scripts/check-release.mjs
node scripts/prepare-release.mjs
```

Публикуй `dist/logpulse-source.tar.gz` либо проверенные исходники. Архив строится по allowlist, а затем его состав сверяется: реальные env-файлы, agent.env/wazuh.env, spool, дампы, ключи, node_modules, .next и .artifacts не включаются. Сканер не печатает найденные значения. Это дополнительный контроль, не универсальная гарантия обнаружения любого секрета.

Рабочие `.env` не удаляются автоматически: они нужны локальному приложению, но не должны попасть в Git/архив. Если секрет уже был опубликован, сначала отзови/замени его, затем очисти историю репозитория и старые артефакты. Простого .gitignore недостаточно.

Для приватных развёртывочных адресов используй окружение. В примерах допустимы только loopback/зарезервированные адреса; официальные адреса Docker, Telegram, npm и документации оставлены, поскольку нужны работе и проверяемой установке.

## 8. Границы аудита

Проверяется исходный код, зависимости, миграции и изолированные сценарии. Настоящий Wazuh Manager, внешний Telegram, DNS, firewall и Docker daemon конкретного VPS требуют отдельной эксплуатационной проверки. Нужны мониторинг диска, резервные копии и подходящие модели доступа/ограничения запросов на внешнем прокси. LogPulse не обещает многопользовательскую изоляцию, HA или гарантированную фоновую доставку Telegram.
