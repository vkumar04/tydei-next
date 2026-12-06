# tests — how the suites run

Root rules in `/AGENTS.md` apply.

## Suites

| Suite | Command | Files | Needs |
|---|---|---|---|
| Unit | `bun run test:unit` | `**/*.test.ts(x)` across the repo, minus `*.integration.test.ts` | nothing running |
| Integration | `bun run test:integration` | `*.integration.test.ts` (most skip unless `RUN_INTEGRATION=1`, which the script sets) | Docker and the seeded local DB — see below |
| e2e | `bun run test:e2e` | `tests/e2e/**/*.spec.ts` | seeded local DB; Playwright starts or reuses `bun run dev` |
| Visual | `bun run test:visual` | `tests/visual/*.test.ts` | same as e2e |
| e2e on Railway dev | `bun run test:e2e:dev` | same specs as e2e | Railway CLI linked to the project, `jq` |

Vitest excludes `*.spec.ts` and `tests/visual/**`; Playwright owns those.
Playwright runs serially (`workers: 1`, no retries).

Integration tests come in two kinds. Files that call `setupTestDb()`
(`tests/setup/postgres-testcontainer.ts`) get a throwaway Postgres container.
The others import the `prisma` singleton and read and write the database at
`DATABASE_URL` — the seeded local one — creating and deleting their own rows.
Write new ones against the container, and never run the suite with
`DATABASE_URL` pointed at a shared or deployed database.

`lib/actions/__tests__/terms-determinism.integration.test.ts` also skips
unless `RUN_INTEGRATION=1` (and `DATABASE_URL` is reachable); when it runs it
creates and deletes `ContractTermProduct` rows in that database.

These three cover the accrual engine, division SQL and a data migration.
They skip unless `RUN_INTEGRATION=1` and run against the seeded local
database through the `prisma` singleton:

| File | Checks |
|---|---|
| `lib/contracts/accrual-timeline/__tests__/timeline-ledger-parity.integration.test.ts` | runs the accrual engine on spend and carve-out fixtures, then asserts the timeline's earned total equals the `Rebate` ledger |
| `lib/divisions/__tests__/visible-pricing-items.integration.test.ts` | `findVisiblePricingFiles` raw SQL: division visibility, search, and the limit applied after filtering |
| `prisma/__tests__/category-mapping-dedupe-migration.integration.test.ts` | replays the `category_mapping_facility_scope` migration in a scratch schema and checks which duplicate row survives |

Run them after touching the engine, the timeline, division-scoped SQL or that
migration — the unit suite does not execute them.

`tests/setup.ts` runs before every vitest file: it loads `.env`, unsets
`TYPESAFE_API_KEY`, and stubs `requireCan` / `requireCanMutate` /
`getCurrentAccessContext` to a permissive context. It also stubs
`connection()` from `next/server` and the `next/cache` tagging and
revalidation functions. A test of the real gate uses `vi.importActual` or its
own `vi.mock`.

Scanner tests (source-code invariants) live mostly in
`lib/actions/__tests__/`, plus `lib/__tests__/` (comments, migration names),
`tests/uploads/request-body-limits-scanner.test.ts`,
`lib/contracts/__tests__/auth-gate-scanner.test.ts` and
`lib/validators/__tests__/email-normalization-scanner.test.ts`. When one
fails, fix the code it points at. `vendor-division-scope-scanner.test.ts`
keeps its allowlists in the test file — one entry per wide-helper call site
and per raw-SQL aggregate, and an entry that no longer matches a call fails.
See the vendor-division rule in root `AGENTS.md` before adding one.

## Playwright rules

- Import `test` and `expect` from `tests/support/test.ts`, not
  `@playwright/test` — its `page.goto` waits for streamed segments to settle.
- Auth comes from storage states written by `tests/e2e/auth.setup.ts` to
  `tests/e2e/.auth/` (`facility`, `vendor`, `admin`, plus the access-tier
  users `facility-user`, `facility-adv`, `vendor-user`); the visual suite has
  its own `tests/visual/auth.setup.ts` and `tests/visual/.auth/`. Select one
  with `test.use({ storageState })`; don't sign in inside a spec.
- DB assertions and fixtures go through `tests/support/db.ts` (`withDb`,
  `scalar`, `facilityIdByName`, …). Look entities up by name, never by id.
  Don't open your own `pg` client or read `.env` in a spec.
- Rows a spec creates carry an `e2e` prefix and are cleaned up by the spec.
- The dev server Playwright starts has `ANTHROPIC_BASE_URL` pointed at a dead
  port, and specs tagged `@real-ai` are skipped. `E2E_REAL_AI=1` lifts both
  guards and spends API credits — only for a change to an AI path, once. A dev server
  that is already running is reused with its real key, so stop it first.
- `tests/e2e/server-prefetch.spec.ts` holds a per-page budget of server-action
  POSTs on load. A page that starts fetching on mount instead of prefetching
  fails it.

## Ports and parallel runs

The base URL is `http://localhost:${PORT ?? 3000}`. To run beside another
checkout or dev server, set all three together:

```bash
PORT=3100 BETTER_AUTH_URL=http://localhost:3100 NEXT_PUBLIC_SITE_URL=http://localhost:3100 bun run test:e2e
```

With only `PORT` set, sign-in fails because the auth origin no longer matches.

## Remote mode

`E2E_BASE_URL` points Playwright at a deployed app and skips the local web
server. In that mode `tests/support/db.ts` requires `E2E_DATABASE_URL` and
throws if it is missing: with a bare `E2E_BASE_URL`, specs would write through
the remote app and assert against the local database.

Use `bun run test:e2e:dev` (`scripts/e2e-dev.sh`). It reads the dev Postgres
`DATABASE_PUBLIC_URL` through the Railway CLI at run time, sets both variables
(`E2E_BASE_URL` defaults to the dev deployment), passes extra arguments to
Playwright, and refuses `RAILWAY_E2E_ENVIRONMENT=production`. Never print or
commit the URL.

The specs that run are the ones in your working tree; only the app and the
database are remote. Run it from a checkout at the commit dev is deployed
from (`git fetch && git checkout origin/dev`, or a worktree of it). The main
checkout can be behind dev, and stale specs then fail against newer UI — or
pass without covering what changed.

## Engine scenario suite — `tests/e2e/scenarios/`

Deterministic end-to-end checks of imports and the rebate engine. Scenarios
are data in `tests/support/scenarios.ts`: each `Scenario` declares a contract,
one term with its tiers, the source rows (COG lines, POs, invoices) and
`expected` — basis, tier and earned dollars per quarter.

- **Expected values are computed by hand** from the contract terms, written as
  literals or plain arithmetic. Never derive them by calling engine code, and
  never paste in what the app produced.
- A scenario whose rebate is driven by COG declares `pricing` for its SKUs.
  The engine counts only COG rows matched to the contract, so a SKU with no
  pricing row accrues nothing.
- Periods come from `completedQuarters()` — the last three complete quarters
  relative to today — so nothing depends on the calendar date.
- All fixtures use the scenario prefixes (`E2E Scn ` vendors and contracts,
  `e2e-scn-` contract ids, `PO-SCN-` PO numbers). `cleanupScenarios()` deletes
  by those prefixes before and after the run; anything a scenario creates must
  be reachable from them.
- The spec is serial and drives the real UI (COG import dialog, Recompute
  Earned Rebates, EDI 810 upload), then asserts both the `Rebate` rows in the
  database and the totals the contract page shows.
- A new engine writer or tier rule gets a scenario here. If an engine change
  alters an existing scenario's numbers, recompute the expectation by hand and
  confirm the new number is the correct one before changing it.

`pricing-chunked.spec.ts` covers a multi-chunk contract pricing import
(duplicate SKUs across chunks, unique key on `contractId` + `vendorItemNo`).

## Division isolation — `tests/e2e/vendor-division-isolation.spec.ts`

Assigns the seeded "Stryker Mako Service Plan" contract to the Stryker `INST`
division, checks that the `vendor-user` account (outside the division) loses
it from the list and gets a 404 on its detail page while the `vendor` super
user still sees it, and clears the assignment in `afterAll`. It depends on
that contract and division being in the seed.

## Seeding

The integration, e2e and visual suites need a seeded database, and the seed
deletes every row first (`prisma/seeds/clean.ts`). `prisma/seed.ts` checks
`prisma/seed-guard.ts` before it connects and exits 1 unless one of these
holds:

- the host is local (`localhost`, `127.0.0.1`, `::1` or a socket path) and
  either `ALLOW_SEED=1` is set (needed for the documented default database
  `tydei`) or the database name has a `test`, `e2e` or `tmp` part
  (`tydei_test`, `tydei-e2e`, `tmp_agent_3`);
- the host is remote and both `ALLOW_SEED=1` and
  `ALLOW_REMOTE_SEED=<that exact hostname>` are set.

It always refuses:

- Railway hosts (`*.rlwy.net`, `*.railway.internal`, `*.up.railway.app`);
- `ALLOW_SEED` or `ALLOW_REMOTE_SEED` written in a `.env*` file in the working
  directory. Bun loads those files on every run, so consent must come from the
  shell, one command at a time;
- a `DATABASE_URL` whose host and `?host=` query parameter disagree. When only
  `?host=` is given, that is the host checked, as `pg` would connect to it.

So the usual local reseed is `ALLOW_SEED=1 bun run db:seed`. No script, test
or Playwright setup calls the seed; seed it yourself before running those
suites.

## CI

`.github/workflows/ci.yml` runs on pull requests to `dev` and `main` and on
pushes to `dev` (so two merged PRs that collide are caught after merge): install
with the `mise.toml` runtimes, `bun install --frozen-lockfile`,
`bunx prisma generate`, `bunx tsc --noEmit`, `bun run lint:ci`, and the vitest
suite (integration files skip without `RUN_INTEGRATION=1`). On PRs into `dev`
only, it also runs `scripts/check-migration-order.ts origin/dev` (migration
naming rules: root `AGENTS.md` → Parallel agents). It sets `RESEND_API_KEY=re_dummy` and an unreachable
dummy `DATABASE_URL`, and holds no secrets. The runner's clock is UTC, so
date-sensitive tests must pin their clock (`vi.setSystemTime`). The checkout is
full-depth, without persisted credentials, so the scanners that list tracked
files and the base comparison work.

A separate `Integration tests` job runs on the same triggers: a
`postgres:18.7-alpine` service container with the database `tydei_ci_test`
on `127.0.0.1` (the `test` part lets the seed guard pass without
`ALLOW_SEED`), `prisma migrate deploy`, `bun run db:seed`, then
`bun run test:integration`. The testcontainers files use the runner's Docker;
the job pre-pulls their Postgres and Ryuk images. It holds no secrets either
(`RESEND_API_KEY=re_dummy`). e2e and visual suites do not run in CI.
