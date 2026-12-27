# Как запустить Logpulse у себя

Подробное описание файлов, архитектуры и мест для изменения настроек находится в [справочнике по структуре проекта](./project-guide.md). В работающей панели он доступен на странице `/docs`.

У проекта две части:

1. **Панель + PostgreSQL** — принимает логи, хранит их и отправляет Telegram-алерты.
2. **Python-агент** — работает на наблюдаемом VPS и отправляет новые строки журналов в панель.

Один `agent.py` без работающей панели не отправляет сообщения в Telegram. Панель и агент можно запустить на одном VPS.

## Рекомендуемый вариант: Docker Compose

Нужен обновлённый архив проекта с файлами `start.sh`, `Dockerfile`, `compose.yaml` и папкой `drizzle/`. Если скачивали проект до появления этих файлов, скачайте его заново. Для первой сборки разумно выделить от 2 ГБ RAM и несколько ГБ свободного диска; большой поток логов потребует больше ресурсов.

### 1. Установите Docker

- На VPS Linux: [Docker Engine](https://docs.docker.com/engine/install/) и [Compose plugin](https://docs.docker.com/compose/install/linux/).
- На Windows/macOS: [Docker Desktop](https://docs.docker.com/desktop/). Для `start.sh` используйте Bash: на Windows — WSL или Git Bash с доступным Docker CLI.
- Скрипту также нужен `openssl`, обычно уже установленный на Linux/macOS. На Ubuntu его можно установить через `sudo apt install openssl`.

Проверьте, что работают `docker version` и `docker compose version`. Для автоматического ожидания готовности используется современный Compose v2 с поддержкой `up --wait`.

### 2. Распакуйте проект и запустите

Откройте терминал в папке, где находятся `package.json` и `start.sh`:

```bash
bash start.sh
```

Скрипт:

- создаст `.env.selfhost` с отдельными случайными паролями базы и панели;
- не перезапишет этот файл при повторном запуске;
- соберёт приложение, запустит PostgreSQL и применит новые миграции;
- дождётся успешного healthcheck панели.

Первая сборка занимает несколько минут. Завершение команды не останавливает контейнеры. Они работают в фоне и автоматически запускаются после перезагрузки машины, когда запускается Docker.

**Если Docker запущен на вашем компьютере:** откройте http://localhost:3000.

**Логин:** `admin` (либо значение `DASHBOARD_USER`). **Пароль:** значение `DASHBOARD_PASSWORD` в файле `.env.selfhost`. Откройте этот файл локально, например `nano .env.selfhost`. Не отправляйте его в чат, Git или скриншоты.

### 3. Если панель работает на VPS, а домена пока нет

По умолчанию порт 3000 привязан **только к localhost VPS**. `http://IP_СЕРВЕРА:3000` специально не доступен из интернета: пароли и реальные логи не должны передаваться по публичному HTTP.

На своём компьютере откройте отдельный терминал и создайте SSH-туннель, заменив имя пользователя и IP:

```bash
ssh -N -L 3000:127.0.0.1:3000 your-user@YOUR_VPS_IP
```

Не закрывайте этот терминал, пока пользуетесь панелью. В браузере своего компьютера откройте http://localhost:3000. Если локальный порт 3000 занят, замените первое `3000` в команде, например на `3001`, и откройте http://localhost:3001.

Для агента **на том же VPS**, где работает Docker, адрес панели — `http://127.0.0.1:3000`. Это разрешённое локальное HTTP-соединение. Для агента на другом VPS настройте публичный HTTPS по следующему разделу.

### 4. Публичный доступ через домен и HTTPS

1. Создайте DNS-запись A для своего поддомена, например `logs.example.com`, на IPv4 VPS. Если есть AAAA, она тоже должна указывать на этот VPS.
2. Освободите и откройте входящие TCP-порты 80 и 443 в firewall сервера и панели провайдера. UDP 443 необязателен и нужен для HTTP/3.
3. Откройте `.env.selfhost` и укажите только имя домена:

```dotenv
LOGPULSE_DOMAIN=logs.example.com
```

4. Повторите запуск:

```bash
bash start.sh
```

Скрипт включит профиль HTTPS. Caddy получит сертификат и перенаправит HTTP на HTTPS. После выпуска сертификата откройте `https://logs.example.com`.

Если хотите настроить домен **до первого запуска**, сначала выполните `bash start.sh --configure`, отредактируйте `.env.selfhost`, затем выполните `bash start.sh`.

Если 80/443 уже заняты вашим Nginx, Apache или Caddy, оставьте `LOGPULSE_DOMAIN` пустым и настройте существующий HTTPS reverse proxy на `127.0.0.1:3000`. Не запускайте два прокси на одних и тех же портах.

### 5. Подключите Telegram

1. Создайте бота в [@BotFather](https://t.me/BotFather).
2. В `.env.selfhost` заполните `TELEGRAM_BOT_TOKEN` и, при желании, `TELEGRAM_CHAT_ID`.
3. Повторите `bash start.sh`, чтобы контейнер получил новые переменные. Простого `docker compose restart` для изменения окружения недостаточно.
4. Напишите боту `/start` или добавьте его в канал с правом отправки сообщений.
5. В панели откройте «Telegram», сохраните Chat ID и нажмите «Проверить связь».

Если Chat ID уже сохранён в интерфейсе, он имеет приоритет над `TELEGRAM_CHAT_ID` из файла окружения. Токен бота никогда не передаётся в браузер.

### 6. Подключите агент

Если на VPS уже работает Wazuh, используйте [отдельную инструкцию интеграции](./wazuh-integration.md). Коллектор `LOGPULSE_MODE=wazuh` читает готовые алерты Wazuh 4.x; обычный операционный агент не должен повторять auth/audit/syslog. Сначала обновляется панель и миграции, потом агент v2.

В панели нажмите **«Добавить сервер»**, сохраните одноразово показанный токен и выполните предложенные команды **на наблюдаемом VPS**.

Важно:

- Агент запускается на хосте, не внутри контейнера панели: контейнер не видит системные журналы VPS.
- Нужен Python 3.9+ и права чтения выбранных файлов.
- `LOGPULSE_URL` должен быть адресом панели, доступным именно с VPS агента. Для удалённой панели используйте HTTPS.
- `LOGPULSE_FILES` содержит явные реальные пути, например `/var/log/nginx/error.log,/var/log/my-app/error.log`. Не добавляйте повторно auth/audit/syslog, если они уже относятся к Wazuh. Для Wazuh-коннектора используется отдельный режим и alerts.json.
- На системах только с journald сначала настройте запись нужных журналов в файлы через rsyslog.
- По умолчанию агент читает только новые строки. Для чтения с начала при первом запуске можно задать `LOGPULSE_FROM_START=1`.

Для постоянной работы используйте приложенный `public/logpulse-agent.service`. Пошаговая инструкция есть в справке панели и в `README.md`.

После первого heartbeat сервер станет онлайн. Когда появятся реальные серверы, панель перестанет автоматически показывать демо-данные.

## Управление и диагностика

Все команды ниже выполняются из папки проекта. Для команд с HTTPS-сервисом используйте профиль `--profile https`.

Показать состояние:

```bash
docker compose --env-file .env.selfhost --profile https ps
```

Посмотреть логи приложения:

```bash
docker compose --env-file .env.selfhost logs --tail=100 -f app
```

Логи базы:

```bash
docker compose --env-file .env.selfhost logs --tail=100 db
```

Логи HTTPS-прокси:

```bash
docker compose --env-file .env.selfhost --profile https logs --tail=100 caddy
```

Остановить приложение, сохранив данные:

```bash
docker compose --env-file .env.selfhost --profile https down
```

Запустить снова или пересобрать после изменения исходников/окружения:

```bash
bash start.sh
```

**Не добавляйте `-v` к команде `down`: этот флаг удалит volumes, включая базу логов.** Перед обновлением делайте резервную копию базы и храните `.env.selfhost` в защищённом месте.

### Частые проблемы

- **Docker недоступен:** убедитесь, что Docker Engine/Docker Desktop запущен и у текущего пользователя есть право обращаться к daemon. Не выдавайте посторонним доступ к Docker socket: это фактически административный доступ к машине.
- **Порт 3000 занят:** измените `APP_PORT` в `.env.selfhost`, например на `3001`, и повторите запуск. Для локального агента и SSH-туннеля также используйте новый порт.
- **Ошибка аутентификации PostgreSQL после изменения пароля:** `POSTGRES_PASSWORD` применяется при первой инициализации volume. Не меняйте эту переменную у существующей базы без отдельной смены пароля роли в PostgreSQL. Не удаляйте `.env.selfhost`, пока используете его базу.
- **Сайт по домену не открывается:** проверьте DNS, доступность TCP 80/443, отсутствие другого сервиса на этих портах и логи Caddy.
- **Ошибка миграции `relation already exists`:** стартовая миграция предназначена для новой пустой базы. Если вы раньше создавали таблицы через `drizzle-kit push`, не применяйте поверх них начальную миграцию вслепую. Используйте отдельную новую базу или подготовьте baseline истории миграций с резервной копией. Данные автоматически не удаляются и принудительный `push --force` не запускается.
- **Сервер онлайн, но логов нет:** heartbeat может поступать даже без доступных файлов. Проверьте `LOGPULSE_FILES`, права чтения, наличие новых строк и журнал службы агента.
- **После отправки формы ошибка доступа:** при production-запуске панель защищена HTTP Basic. Введите логин и пароль из `.env.selfhost`; не используйте пароль PostgreSQL вместо пароля панели.

## Запуск без Docker — для тех, кто уже администрирует Node.js/PostgreSQL

Нужны Node.js 22, npm и PostgreSQL 16+. Создайте отдельную **новую пустую** базу и пользователя с длинным уникальным паролем.

1. Скопируйте `.env.example` в `.env` и заполните `DATABASE_URL`, `DASHBOARD_PASSWORD` и настройки Telegram. Минимальная длина пароля БД — 16 символов, панели — 12. Спецсимволы пароля в `DATABASE_URL` должны быть URL-кодированы.
2. Установите зависимости и соберите проект:

```bash
npm ci
npm run build
```

`package-lock.json` входит в репозиторий: используйте именно `npm ci`.

3. Проверьте конфигурацию и запустите приложение:

```bash
node scripts/start-production.mjs --check
node scripts/start-production.mjs
```

Production-скрипт применит только новые миграции через Drizzle, затем запустит Next.js. По умолчанию он слушает `127.0.0.1:3000`. Для постоянной работы используйте systemd/другой менеджер процессов и существующий HTTPS reverse proxy. Не используйте `npm run dev` для публичного production-сервера.

Для уже созданной локальной sandbox-базы, которая использовала `drizzle-kit push`, сохраните прежний способ работы со схемой до подготовки корректного baseline. Не смешивайте `push` и `migrate` на одной production-базе без плана перехода.


## Дополнение после аудита безопасности

Предыдущие разделы сохранены. Актуальные защитные требования и переход старого PostgreSQL volume описаны в [дополняющем руководстве](./open-source-guide.md). Без корректного пароля теперь доступна только страница настройки; административные API закрыты. Новый POSTGRES_ADMIN_PASSWORD отделён от пароля приложения.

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


Проверка и публикация: `node scripts/test-suite.mjs`, `node scripts/check-release.mjs`, `node scripts/prepare-release.mjs`. Рабочие env-файлы и старые volumes не удаляйте.
