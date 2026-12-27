# Security policy

LogPulse is a single-owner, self-hosted log viewer and Wazuh 4.x companion. It is not a multi-tenant SIEM or an incident-response authority.

## Reporting

Use the repository host's private vulnerability reporting feature. The maintainer should enable it before making the repository public. No private email address, API key or deployment domain is embedded here. Do not place production logs, credentials, tokens or private hostnames in public issues. Supply a minimal redacted reproducer and the affected version instead.

## Security boundary

- Administrative pages and APIs require HTTP Basic with a configured password. Missing/invalid configuration fails closed. The unauthenticated root is a setup-only page and does not query application data.
- Collector endpoints require their own scoped Bearer token. Syntax is checked before SQL; validity/revocation is checked by one indexed credential lookup before business operations.
- `/api/health` deliberately returns only readiness. Read-only source documentation, the collector script and the named public assets are public. They contain no configured credentials.
- Use HTTPS for external access. The application host port is loopback-only in Compose; PostgreSQL has no host-published port. Never expose a development server or debugger publicly.
- Fresh Docker installations use a separate PostgreSQL administrator and a non-administrative application role. Existing volumes require the documented explicit role transition; secrets are not silently rotated.
- The collector requires POSIX/Linux filesystem semantics. Spool files are owned regular files with mode 0600, atomic replacement and a single-writer lock. Log symlinks are allowed only inside the configured log directory.
- Masking is defense in depth, not a complete secret/PII classifier. Treat logs, queues, backups and collector policies as sensitive.

## Release controls

Run `node scripts/check-release.mjs` and use `node scripts/prepare-release.mjs` for a source archive. The archive allowlist excludes runtime environment files, agent.env/wazuh.env, queues, backups, keys, build output and test artifacts. `.gitignore` does not remove already committed secrets from history: revoke any exposed credentials and review/sanitize history before publishing.

## Limits

The audit covers this source tree and the provided tests, not a deployed Wazuh Manager, production host, Docker daemon, DNS or external Telegram service. Independent deployment review is still required. Add edge rate limiting/VPN/SSO where the exposure model requires it. Background retry of Telegram delivery and zero-loss ingestion during arbitrary storage/rotation failures are not guaranteed.
