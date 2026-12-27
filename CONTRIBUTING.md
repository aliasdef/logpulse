# Contributing to LogPulse

1. Use Node.js 22.18+ and Python 3.9+ on Linux/POSIX. The minimum Node version supports the TypeScript imports used by the test scripts.
2. Work on a local test PostgreSQL instance. Do not point integration tests at a production API or reuse real Telegram credentials.
3. Preserve the security boundaries described in SECURITY.md. Administrative authorization belongs both in proxy and handlers; collector tokens are separate credentials.
4. Keep TypeScript and Python collection/masking behavior consistent. Add tests for changes to formats, filters and acknowledgements.
5. Generate new Drizzle migrations rather than rewriting applied migrations. Review SQL and preserve existing data.
6. Run `npm run lint`, `npx next typegen`, `npm exec tsc -- --noEmit --pretty false --noUnusedLocals --noUnusedParameters`, and `npm run build`.
7. Install Chromium with `npx playwright install --with-deps chromium`, then run `node scripts/test-suite.mjs`. It creates a fresh database and a restricted role, starts loopback-only test servers, clears Telegram credentials, runs the suites and removes all owned resources.
8. Run `npm audit` and `node scripts/check-release.mjs` before submitting a change.

Do not commit `.env`, `.env.selfhost`, `agent.env`, `wazuh.env`, production logs, spool files, certificates/private keys, database dumps or `.artifacts/`. Use reserved example addresses and placeholders. Updating `.gitignore` is not sufficient if a secret was already committed.

New behavior should be added to the existing guides, with links to the relevant sections. The publication/install supplement is public/open-source-guide.md. Before the first public release, the maintainer must confirm copyright ownership and the selected MIT license, and enable private vulnerability reporting.
