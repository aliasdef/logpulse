<div align="center">

# 📈 Logpulse

[Русский](README.md) · **English**

**Your VPS logs in one dashboard, important events straight to Telegram.**

Self-hosted · Next.js · PostgreSQL · Python agent · Wazuh 4.x · MIT

[Features](#-features) · [Quick start](#-quick-start) · [Agent](#-server-agent) · [API](#-api) · [Documentation](#-documentation)

![Logpulse overview](docs/screenshots/dashboard.png)

<sub>Screenshots show demo data.</sub>

</div>

> [!NOTE]
> The web interface and the detailed guides are currently in Russian only.

## Why

With several servers, reading logs over SSH is slow, and you learn about a full disk or a password brute-force too late. Logpulse collects the log files you choose, shows them in a single stream and notifies you when one of your rules fires. It runs on your own server, so your logs are stored with you.

## ✨ Features

- **Unified log stream** with search, server and level filters, and CSV export.
- **Alert rules:** substring, source, level, threshold per time window and cooldown.
- **Telegram notifications** with retries on failure.
- **Lightweight agent** in pure Python with no third-party packages: on-disk queue, log rotation support, deduplication.
- **Collection policies:** choose in the dashboard what to keep and what to drop.
- **Wazuh 4.x integration:** Wazuh does the detection, Logpulse filters and delivers the results.
- **Secure defaults:** the dashboard stays closed without a password, logins are rate limited, common secrets are masked before storage.

![Log stream](docs/screenshots/logs.png)

## 🧩 How it works

```mermaid
flowchart LR
    A["Your VPS<br/>agent.py"] -- HTTPS + token --> P["Logpulse dashboard<br/>Next.js"]
    W["Wazuh 4.x<br/>alerts.json"] -- agent.py --> P
    P --> D[("PostgreSQL")]
    P -- by rules --> T["Telegram"]
    U["You"] -- browser --> P
```

## 🚀 Quick start

Requires Docker Engine and Compose v2.

```bash
git clone https://github.com/aliasdef/logpulse.git
cd logpulse
bash start.sh
```

The script creates `.env.selfhost` with random passwords, builds the dashboard, starts PostgreSQL and applies migrations.

- URL: **http://localhost:3000**
- Login: `admin`
- Password: `DASHBOARD_PASSWORD` from `.env.selfhost`

On a VPS without a domain, use an SSH tunnel. For public access, set `LOGPULSE_DOMAIN` in `.env.selfhost` and run `bash start.sh` again: Caddy will set up HTTPS automatically. `bash start.sh --configure` only creates the configuration.

<details>
<summary><b>Running without Docker</b></summary>

Requires Node.js 22.18+ and a new, empty PostgreSQL database. Fill in `.env` based on `.env.example`, then:

```bash
npm ci
npm run build
node scripts/start-production.mjs
```

Run it under a process manager. The database role must not have administrative privileges. Do not apply the initial migration over existing tables.

</details>

### Dashboard settings

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (without Docker) |
| `DASHBOARD_PASSWORD` | Required dashboard password, 12 characters or more |
| `DASHBOARD_USER` | Login, `admin` by default |
| `TELEGRAM_BOT_TOKEN` | Bot token from @BotFather |
| `TELEGRAM_CHAT_ID` | Initial chat ID; the value saved in the dashboard takes priority |
| `LOGPULSE_DOMAIN` | Domain for HTTPS in the Docker setup |

## 🛰 Server agent

Requires Linux and Python 3.9+. Click **«Добавить сервер»** (Add server), save the token (it is shown only once) and download `/agent.py` from the dashboard.

| Variable | Purpose |
| --- | --- |
| `LOGPULSE_URL` | HTTPS address of the dashboard |
| `LOGPULSE_TOKEN` | Token of this connection |
| `LOGPULSE_MODE` | `logs` (default) or `wazuh` |
| `LOGPULSE_FILES` | Comma-separated file paths. Defaults to `/var/log/nginx/error.log`, or `/var/ossec/logs/alerts/alerts.json` for Wazuh |
| `LOGPULSE_SPOOL` | File holding the queue and read positions |
| `LOGPULSE_FROM_START` | `1` to read a file from the beginning on the first run |

<details>
<summary><b>Running as a systemd service</b></summary>

1. Create a system user `logpulse` without a login shell.
2. Put the agent in `/opt/logpulse/agent.py` (owned by root, not writable by the agent).
3. Write the variables to `/etc/logpulse/agent.env`, mode 0600, owned by root.
4. Copy `public/logpulse-agent.service` to `/etc/systemd/system/`.
5. Run `systemctl daemon-reload` and `systemctl enable --now logpulse-agent`.

The agent user needs read access to the selected files (group `adm` by default). If your system logs only to journald, configure rsyslog.

</details>

The queue holds up to 10,000 events; reading pauses when it is full. If logs rotate during a long outage, unread lines may be lost.

For Wazuh there is a [separate guide](public/wazuh-integration.md). Wazuh 5/WCS is not supported.

## 🔔 Telegram

1. Create a bot with @BotFather and set `TELEGRAM_BOT_TOKEN`.
2. Send the bot `/start`, or add it to a channel with permission to post.
3. In the Telegram section, enter the chat ID or `@channel_name`.
4. Send a test alert.

A failed delivery is retried once a minute for an hour. If Telegram's response is lost to a timeout, a message may arrive twice.

## 🔌 API

`POST /api/ingest` with the header `Authorization: Bearer <token>`:

```json
{"events":[{"id":"550e8400-e29b-41d4-a716-446655440000","message":"sshd: Failed password for invalid user admin","source":"sshd","level":"ERROR","timestamp":"2026-01-01T12:00:00Z"}]}
```

Only `message` is required. For safe retries, send a stable UUID in `id`. An empty `events` array acts as a heartbeat. Limits: 200 events and 1 MB per request; messages longer than 8000 characters are truncated. Invalid events are listed in `rejectedIndices`, the rest are accepted.

## 🔒 Security and limitations

- Expose the dashboard only over HTTPS.
- Masking cannot guarantee that every secret is removed: filter sensitive data at the source too.
- Events and alerts are kept for 1 to 365 days and cleaned up in the background.
- This is a single-owner tool, not a multi-user SaaS or a SIEM replacement.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## 📚 Documentation

The guides below are in Russian.

- [Project structure and modification guide](public/project-guide.md), also available in the dashboard at `/docs`
- [Installation on your own VPS](public/self-hosting.md)
- [Publishing and upgrading](public/open-source-guide.md)
- [Connecting Wazuh](public/wazuh-integration.md)
- [Contributing](CONTRIBUTING.md) (English)

## 🧪 Checks

```bash
npm run lint
npx next typegen && npx tsc --noEmit
npm run build
node scripts/test-suite.mjs
```

The full run needs a local PostgreSQL (`TEST_ADMIN_DATABASE_URL`) and Chromium (`npx playwright install --with-deps chromium`). It creates a temporary database and removes it afterwards.

## License

[MIT](LICENSE). The Inter font is distributed under [SIL OFL 1.1](public/fonts/OFL.txt), see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Wazuh is a third-party product; Logpulse is not an official Wazuh component.
