# Moj KompMajstor portal

Moj KompMajstor is a shared operational record for a small IT provider and its
clients. It combines support requests, managed systems, work logs, decisions,
projects, renewals, documents, correspondence, monitoring signals, monthly
briefs, and opt-in public status pages.

This directory contains the Preact front end, D1 schema, deterministic demo
data, and automated tests. The API and event handlers live in
[`../functions/portal`](../functions/portal), while
[`../src/worker.ts`](../src/worker.ts) routes portal and status hostnames.

## Local demo

From the repository root:

```powershell
npm ci
npm run db:local:migrate
npm run db:local:seed
npm run dev:portal
```

Open `http://moj.localhost:8787` and sign in as `ana@example.test`. Demo mode
returns a single-use development login link in the UI, so no email provider is
required.

Local Wrangler state is written to `../.wrangler-kompmajstor-public`, outside
the static asset root. This prevents local D1, R2, and Queue files from causing
a Windows file-watch loop.

To inspect an opt-in public status page:

```powershell
npm run dev:status
```

Then open `http://status.localhost:8787/primjer`.

## Architecture

- `src/` — Preact client and operator applications.
- `public/` — portal and status styles plus static status-page JavaScript.
- `migrations/` — append-only D1 schema.
- `seed.sql` — fictional local data only.
- `tests/portal.test.ts` — isolated Worker/API behavior.
- `tests/integration.mjs` — live local API workflow.
- `tests/browser.mjs` — client and operator accessibility/layout smoke tests.
- `tests/status-browser.mjs` — public status page and badge smoke tests.

The Vite build writes to `portal/dist/`. That directory is intentionally
ignored because it is generated:

```powershell
npm run build:portal
```

## Security model

Client authentication is passwordless. Login links are single-use, expire
after 15 minutes, and create an HttpOnly session. Authentication responses do
not reveal whether an address is registered.

Operator endpoints require a valid Cloudflare Access identity and an explicit
operator allowlist. The Worker validates the Access JWT instead of trusting
only the edge decision. Local demo mode replaces that external dependency with
a fictional operator identity.

Every client-facing read and mutation is scoped to an organization. Files are
stored under organization-specific R2 keys, webhook payloads use timestamped
HMAC signatures, and mutable actions produce audit records. AI output remains
a draft until a human operator reviews or publishes it.

## Event paths

- HTTP requests drive the client, operator, and public status APIs.
- Queue messages decouple email delivery from user-facing requests.
- Cloudflare Email Routing can turn verified inbound mail into correspondence
  threads or case events.
- Scheduled work expires stale sessions and marks old monitoring signals as
  unknown.
- Monitoring webhooks accept stable deduplication keys and signed payloads.

## Validation

```powershell
npm run check
```

With `npm run dev:portal` running in another terminal:

```powershell
npm run test:integration
npm run test:browser
```

With `npm run dev:status` running:

```powershell
npm run test:status
```

The browser tests write disposable screenshots under `.portal-test/`.

## Public-mirror boundary

The committed `wrangler.toml` contains demo names and placeholder identifiers.
It has no production routes or secrets. Production resource IDs, operational
allowlists, client records, deployment settings, and private history are not
part of this repository.
