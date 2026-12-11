# TYDEi Platform

Healthcare contract-management SaaS. Facilities track vendor contracts, rebate
tiers, cost-of-goods (COG) data, case costing and invoice validation. Vendors
manage their contracts, submit proposals and track performance. The app is
multi-tenant and holds PHI and financial data.

| Portal | URL prefix | Purpose |
|---|---|---|
| Facility | `/dashboard` | Contracts, COG data, rebates, purchase orders, invoices, case costing, analysis, reports |
| Vendor | `/vendor` | Contract submissions, performance, market share, proposals, reports |
| Admin | `/admin` | Tenants, users, billing, payor contracts |

Working on the code with an AI agent, or want the rules the test suite
enforces? Read [`AGENTS.md`](AGENTS.md). Directory-specific notes:
[`app/api/AGENTS.md`](app/api/AGENTS.md),
[`lib/contracts/recompute/AGENTS.md`](lib/contracts/recompute/AGENTS.md),
[`tests/AGENTS.md`](tests/AGENTS.md).

## Stack

| Area | Choice |
|---|---|
| Framework | Next.js 16.5 — App Router, Turbopack, Cache Components, React Compiler |
| UI | React 19.3, Tailwind CSS v4, shadcn/ui, Radix, Lucide, Recharts, Sonner |
| Language | TypeScript 7 (strict) |
| Data | PostgreSQL 18, Prisma 7 with the `pg` driver adapter |
| Client data | TanStack Query 5, TanStack Table |
| Forms / validation | react-hook-form, Zod 4 |
| Auth | Better Auth (organizations, Stripe plugin) |
| AI | Vercel AI SDK with Anthropic Claude 5.5 (Opus / Sonnet / Haiku); TypeSafe Jev for import column mapping and extraction cross-checks |
| Files | S3-compatible object storage; PDF parsing and OCR (mupdf, pdf-parse, tesseract.js) |
| Payments / email | Stripe, Resend + React Email |
| Tooling | Bun, oxlint, Vitest, Playwright |
| Hosting | Railway |

## Prerequisites

- [mise](https://mise.jdx.dev) — installs the Node and Bun versions pinned in
  `mise.toml` (`mise install`). `package.json` `engines` accepts only that
  Node major and Bun minor line.
- [Docker](https://docs.docker.com/get-docker/) — local PostgreSQL, and the
  containers some integration tests start.
- Optional: the [Railway CLI](https://docs.railway.com/guides/cli) and `jq`,
  for running e2e against the dev environment and refreshing the production
  snapshot.

## Setup

```bash
mise install                 # node + bun from mise.toml
bun install
docker compose up -d         # Postgres 18 on host port 5435
cp .env.example .env         # then fill in the values you need
bun run db:push              # create the schema
ALLOW_SEED=1 bun run db:seed # wipes the DB first, then demo data + sanity check
bun dev                      # http://localhost:3000
```

Postgres listens on host port **5435** (5432 is usually taken by another local
instance). With `SHOW_DEMO_LOGINS=true`, the login page shows one-click demo
buttons for each portal and access tier.

## Environment variables

Names only — see `.env.example` for the local defaults.

| Variable | Used for |
|---|---|
| `DATABASE_URL` | Postgres connection (required) |
| `BETTER_AUTH_SECRET` | session signing (required) |
| `NEXT_PUBLIC_SITE_URL` | public site URL (required; must match the port you serve on) |
| `BETTER_AUTH_URL` | auth origin; optional — falls back to `NEXT_PUBLIC_SITE_URL`. When set it must match the port you serve on |
| `ANTHROPIC_API_KEY` | every Claude surface — extraction, chat, analysis, reports |
| `TYPESAFE_API_KEY` | Jev column mapping and extraction cross-check; unset → local header matching, no cross-check |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_PRICE_ID`, `STRIPE_ENTERPRISE_PRICE_ID` | billing |
| `RESEND_API_KEY` | email |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | document storage |
| `CRON_SECRET` | bearer token for `/api/cron/synthesize-alerts`; unset → the route returns 404 |
| `SHOW_DEMO_LOGINS` | `true` renders the demo login buttons; anything else hides them and sends no demo credentials to the client |
| `DATABASE_POOL_MAX`, `DATABASE_STATEMENT_TIMEOUT_MS` | optional pool size (default 15) and statement timeout (default 30000) |

Local development needs only the required three; the rest switch on their
features.

## Commands

```bash
bun dev                    # dev server (Turbopack, port 3000)
bun run build              # prisma generate + next build + standalone postbuild
bun start                  # serve the standalone build

bun run db:push            # push the Prisma schema (local iteration)
bun run db:migrate         # create/apply a migration in development
ALLOW_SEED=1 bun run db:seed  # wipe and seed demo data (refused without ALLOW_SEED=1)
bun run db:studio          # Prisma Studio

bun run lint               # oxlint
bun run lint:ci            # oxlint, warnings fail
bunx tsc --noEmit          # type-check

bun run test:unit          # Vitest
bun run test:integration   # Vitest integration tests (Docker + seeded local DB)
bun run test:e2e           # Playwright e2e against a local dev server
bun run test:visual        # Playwright page smoke tests
bun run test:e2e:dev       # Playwright e2e against the Railway dev environment
```

## Project layout

```
app/
  (auth)/ (marketing)/     login, sign-up, public pages
  dashboard/               facility portal
  vendor/                  vendor portal
  admin/                   admin portal
  api/                     route handlers: auth, AI, imports, exports, cron, webhooks
components/
  ui/                      shadcn/ui primitives
  shared/                  shells, tables, forms shared by all portals
  contracts/ facility/ vendor/ admin/ import/ pricing/ auth/ marketing/
hooks/                     TanStack Query hooks; *-queries.ts hold shared queryOptions
lib/
  actions/                 server actions, grouped by entity
  api/                     route-handler helpers (bounded bodies, guards, client POST)
  contracts/               contract domain logic; recompute/ is the accrual engine
  rebates/                 tier and rebate math
  cog/                     COG matching, enrichment, savings
  ai/                      model handles, prompts, schemas, Jev integration
  query-keys.ts            TanStack Query key factory
  db.ts                    Prisma client and pool
prisma/
  schema.prisma            data model
  migrations/              migration history
  seed.ts, seeds/          demo data
scripts/                   deploy, snapshot, QA and evaluation scripts
tests/                     Playwright suites, route tests, shared test support
proxy.ts                   session check for portal and API routes
.railway/railway.ts        Railway service definition
```

## Architecture

- **Server components fetch, client components interact.** Pages authenticate
  with `requireFacility()` / `requireVendor()` / `requireAdmin()`, prefetch
  their mount queries into a TanStack `QueryClient`, and hand them to the
  client through `HydrationBoundary`. Client hooks reuse the same
  `queryOptions`, so there is one definition of each query.
- **Mutations are server actions** in `lib/actions/`. Each one authenticates,
  checks the caller's access tier, and scopes every id it receives to the
  caller's facility or vendor.
- **Large payloads use route handlers.** Server-action bodies are capped at
  10MB; imports and uploads go through `app/api/import-*` handlers that check
  origin, session, write access and rate limit before reading a size-limited
  body.
- **Tenant isolation is enforced per query** through shared ownership helpers
  and a scanner test that fails on an unscoped lookup in a server action.
- **Vendor divisions isolate contracts inside a vendor.** A contract assigned
  to a division is visible only to that division's members. A vendor that is
  a secondary party on a grouped contract sees it in lists but not its
  financial detail.
- **Rebates are stored, not computed on read.** The accrual engine
  (`lib/contracts/recompute/`) turns contract terms and COG / PO / invoice
  data into `Rebate` rows; every earned and collected figure reads those rows
  through one shared reducer per metric. Only COG matched to a contract
  counts, a contract shared across facilities reads all of them, and a
  collected period that later recomputes differently gets a separate true-up
  row rather than an edit.
- **Recomputes follow the data.** Imports, re-matching and contract edits
  recompute the affected contracts; a failed step is returned to the client
  and shown as a warning. Each contract also has a Recompute Earned Rebates
  button on its Transactions tab.
- **Category mappings are per facility**, layered over admin-managed global
  defaults.
- **Contract status follows the dates.** Reads derive active / expiring /
  expired from the expiration date; a scheduled job keeps the stored status in
  step.
- **PDFs render on the server** (`lib/pdf.ts`, `/api/reports/pdf`).
- **Design rationale** lives in a graphify knowledge graph (`graphify-out/`,
  generated locally and not committed) rather than in spec documents.

## Testing

| Suite | Command | Covers |
|---|---|---|
| Unit | `bun run test:unit` | business logic, server actions, route handlers, and scanner tests that enforce code invariants |
| Integration | `bun run test:integration` | server actions against a real Postgres — a disposable container for some files, the seeded local database for the rest |
| e2e | `bun run test:e2e` | user journeys, imports, and the deterministic rebate-engine scenarios in `tests/e2e/scenarios` |
| Visual | `bun run test:visual` | each page renders its expected content |

The e2e and visual suites need a seeded local database; Playwright starts the
dev server if one is not running. By default they make no calls to Anthropic.
`E2E_REAL_AI=1` enables the specs that do, and those spend API credits.

To run on a port other than 3000, set `PORT`, `BETTER_AUTH_URL` and
`NEXT_PUBLIC_SITE_URL` together.

`bun run test:e2e:dev` runs the e2e suite against the Railway dev deployment
and its database. It needs the Railway CLI linked to the project and refuses
to run against production. The specs come from your local checkout, so run it
from a checkout of the `dev` branch's current commit.

Before merging: `bunx tsc --noEmit`, `bun run lint:ci`, `bun run test:unit`,
`bun run test:e2e` and `bun run test:visual` all pass.

## Deployment

The app runs on Railway. The service is defined in `.railway/railway.ts`.

| Environment | Branch | URL |
|---|---|---|
| `production` | `main` | https://tydei.com |
| `dev` | `dev` | Railway-generated domain |

Each deploy:

1. builds with `bun install --frozen-lockfile && bun run build`;
2. runs `scripts/prisma-deploy.sh` before the new version takes traffic, which
   applies pending Prisma migrations (`prisma migrate deploy`);
3. starts with `bun run start` and is health-checked at `/api/health`.

Schema changes therefore ship as migration files in `prisma/migrations/`.

Scheduled work — alert synthesis and contract expiry — is one endpoint,
`/api/cron/synthesize-alerts`, called hourly by the GitHub Actions workflow
`.github/workflows/synthesize-alerts.yml`. It can also be dispatched by hand
from the Actions tab.

Deploying a change to rebate logic does not rewrite stored rebates. They
change when a contract is next recomputed — by a data change or the Recompute
Earned Rebates button — so recompute the affected contracts after such a
deploy, then dispatch the alerts workflow.

`bash scripts/refresh-prod-snapshot.sh` copies the production database into a
local container on port 5437 for read-only investigation. It only runs
`pg_dump` against production.

### Before launch

Set `SHOW_DEMO_LOGINS=false` in production and delete the demo users from the
database.
