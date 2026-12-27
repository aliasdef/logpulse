# Как я советую устанавливать и обновлять Logpulse

Здесь я дополняю основные инструкции: [установку](./self-hosting.md), [описание структуры проекта](./project-guide.md) и [подключение Wazuh 4.x](./wazuh-integration.md). Заменять их этот документ не должен.

## 1. Чистый Ubuntu/Debian: ставим Docker из официального репозитория

Мои команды ниже рассчитаны на **чистый** Ubuntu или Debian с sudo. Если сервер уже используется, сначала проверьте работающие контейнеры, старые APT sources и резервные копии. Пожалуйста, не удаляйте пакеты и volumes вслепую.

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

Я использую отдельный ключ с `Signed-By`, а не устаревший `apt-key` и не `curl | sh`. Если у вас уже есть `docker.list`, не создавайте вторую конфигурацию без проверки. Учтите, что участие в группе `docker` фактически даёт права администратора: не добавляйте туда посторонних.

Источники: [Docker для Ubuntu](https://docs.docker.com/engine/install/ubuntu/) и [Docker для Debian](https://docs.docker.com/engine/install/debian/).

## 2. Клонирование и первая настройка

```bash
git clone https://github.com/aliasdef/logpulse.git
cd logpulse
bash start.sh --configure
```

Откройте `.env.selfhost` и заполните только нужные параметры. У файла должны быть права 600. Если Docker доступен вам только через sudo, запускайте `sudo bash start.sh`; созданный root файл тогда редактируйте тоже через sudo. Не передавайте файл с секретами постороннему пользователю.

| Параметр | Что вписать |
| --- | --- |
| `POSTGRES_PASSWORD` | Пароль роли приложения `logpulse`; мой скрипт генерирует его сам |
| `POSTGRES_ADMIN_PASSWORD` | Отдельный пароль `logpulse_admin`; контейнеру приложения он не передаётся |
| `DASHBOARD_USER` | Логин HTTP Basic, по умолчанию `admin` |
| `DASHBOARD_PASSWORD` | Ваш пароль не короче 12 символов; скрипт создаёт случайный |
| `APP_PORT` | Локальный порт на сервере, по умолчанию 3000 |
| `LOGPULSE_DOMAIN` | Ваш домен без протокола и пути; оставьте пустым для localhost и SSH-туннеля |
| `TELEGRAM_BOT_TOKEN` | Токен вашего бота, можно не заполнять |
| `TELEGRAM_CHAT_ID` | Начальный Chat ID, необязательный; значение из интерфейса важнее |

```bash
bash start.sh
```

PostgreSQL у меня не открывает порт на сервере. Приложение слушает только 127.0.0.1, даже если задан домен: снаружи доступ идёт через Caddy по портам 80/443. Без домена используйте SSH-туннель из основной инструкции. Я не советую открывать порт 3000 на 0.0.0.0 ради удобства.

## 3. Обновление старой установки: переход ролей PostgreSQL

Init-скрипт срабатывает **только на пустом volume**. Если просто добавить `POSTGRES_ADMIN_PASSWORD`, существующие роли и пароли не изменятся. При запуске я проверяю, что у роли приложения нет прав SUPERUSER, CREATEDB, CREATEROLE, REPLICATION и BYPASSRLS.

Если в вашей старой установке `logpulse` ещё суперпользователь:

1. Сделайте резервную копию базы и `.env.selfhost` по основной инструкции.
2. Сохраните прежний `POSTGRES_PASSWORD`, обновите код и выполните `bash start.sh --configure`. Скрипт добавит только новый пароль администратора, если его ещё нет.
3. Перезапустите контейнер базы, чтобы он получил новое окружение:

```bash
docker compose --env-file .env.selfhost up -d db
```

4. Проверьте роли. Если `logpulse_admin` уже есть или ваша установка отличается от стандартной, остановитесь и согласуйте переход с администратором базы. Для стандартного старого volume выполните **один раз**:

```bash
docker compose --env-file .env.selfhost exec -T db sh -c 'export PGPASSWORD="$LOGPULSE_APP_PASSWORD"; exec psql -v ON_ERROR_STOP=1 -U logpulse -d logpulse' < deploy/postgres-upgrade-role.sql
```

5. Запустите `bash start.sh` и проверьте healthcheck. Команда из шага 4 не удаляет таблицы и не меняет пароль приложения. Не запускайте этот SQL на новом volume: там администратор уже создан.

Если PostgreSQL установлен без Docker, создайте для приложения отдельную роль с правами только на свою базу. Не указывайте пользователя `postgres` в `DATABASE_URL`.

## 4. Ручной запуск агента и sudo -E

Я советую запускать агент через systemd от непривилегированного пользователя с точечными правами на чтение. Если же нужно разово проверить защищённые журналы вручную, помните: обычный sudo может убрать переменные окружения.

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

Используйте `sudo -E` только из доверенной оболочки: он сохраняет не только переменные агента. Более узкий вариант: `sudo --preserve-env=LOGPULSE_URL,LOGPULSE_TOKEN,LOGPULSE_MODE,LOGPULSE_FILES,LOGPULSE_SPOOL,LOGPULSE_FROM_START python3 /opt/logpulse/agent.py`.

Не запускайте агент вручную одновременно со службой, использующей ту же очередь. Не берите чужой файл очереди или общий каталог вроде `/tmp/spool.json`. Токен мой агент не принимает в аргументах командной строки и не выводит на экран.

## 5. Что мой агент делает для безопасности

Настраивается он переменными `LOGPULSE_URL`, `LOGPULSE_TOKEN`, `LOGPULSE_MODE`, `LOGPULSE_FILES`, `LOGPULSE_SPOOL` и `LOGPULSE_FROM_START`. Пути к файлам должны быть абсолютными, не больше 100 файлов. Агент рассчитан на Linux (POSIX).

- `logpulse-agent.service`: пользователь `logpulse`, группа `adm`, режим `logs`, настройки в `/etc/logpulse/agent.env`, очередь в `/var/lib/logpulse/spool.json`.
- `logpulse-wazuh.service`: отдельные пользователь и группа `logpulse-wazuh`, режим `wazuh`, настройки в `/etc/logpulse/wazuh.env`, очередь в `/var/lib/logpulse-wazuh/spool.json`.
- В обоих unit-файлах я включаю `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices` и `UMask=0077`. Файл окружения, принадлежащий root, systemd читает до смены пользователя.
- После изменения unit-файла выполните `daemon-reload`, после изменения настроек или агента перезапустите службу. Права на журналы зависят от дистрибутива и ротации.
- Если `alerts.json` ведёт ссылкой на датированный файл, цель должна оставаться внутри каталога `alerts`. Агенту нужны проход по каталогам года и месяца и чтение самого файла. Default ACL с одним `r--` не даёт прохода по новым каталогам: после ротации проверьте `r-x` на каталогах и действующее `r--` на JSON-файлах.
- Файл очереди не должен быть ссылкой и не должен использоваться двумя процессами. Свой файл с правами 0644 агент перед чтением ограничивает до 0600, а чужих владельцев, жёсткие ссылки, запись для группы или всех и символические ссылки отклоняет.
- Обычную ротацию и последнюю строку без перевода строки я проверяю тестами. Но гарантировать отсутствие потерь не могу, если `copytruncate` обнулил и снова заполнил файл между опросами или непрочитанный архив удалён.
- Не отключайте проверку TLS. Если у вас корпоративный центр сертификации, добавьте его в доверенные штатным способом. `NODE_TLS_REJECT_UNAUTHORIZED=0` в production я запрещаю.

## 6. Как я проверяю проект

Понадобятся Node.js 22.18+, Python 3.9+, OpenSSL, локальный тестовый PostgreSQL и Chromium:

```bash
npm ci
npx playwright install --with-deps chromium
npm run lint
npx next typegen
npm exec tsc -- --noEmit --pretty false --noUnusedLocals --noUnusedParameters
npm run build
node scripts/test-suite.mjs
```

Скрипт берёт `DATABASE_URL` или отдельный `TEST_ADMIN_DATABASE_URL` **локального** PostgreSQL только для того, чтобы создать временные базу и роль. Не запускайте тесты на рабочем кластере. У тестовой роли приложения нет административных прав.

Он поднимает два локальных сервера, с паролем и без него, прогоняет все проверки, убеждается, что записи удалены, и убирает за собой процессы, базу и роль. Данные Telegram очищаются. Переменные `TEST_BASE_URL`, `UNCONFIGURED_TEST_BASE_URL`, `LOGPULSE_TEST_MODE` и `LOGPULSE_TEST_INSTANCE` он задаёт сам: в production они не нужны и авторизацию не отключают. Healthcheck отдаёт тестовый маркер, только если подключена именно временная база.

Тесты `tests/smoke.mjs` и `tests/wazuh.mjs` меняют данные и без такого подтверждения не запускаются. `python3 tests/collector-policy.py` можно запускать отдельно; он также принимает JSON через stdin, чтобы сравнивать поведение Python и API.

## 7. Что проверить на своём сервере

Мои тесты не проверяют ваш Wazuh Manager, доставку в Telegram, DNS, firewall и Docker на конкретном VPS, поэтому проверьте это после установки. Настройте мониторинг диска и резервные копии, ограничьте доступ к панели. Logpulse не разделяет доступ между несколькими пользователями и не обещает отказоустойчивость или гарантированную доставку уведомлений.
