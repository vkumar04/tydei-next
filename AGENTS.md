# tydei-next — agent instructions

Healthcare contract-management SaaS. Multi-tenant, holds PHI and financial
data. Three portals: facility (`/dashboard`), vendor (`/vendor`), admin
(`/admin`).

Stack: Next.js 16.4 (App Router, Turbopack, Cache Components, React Compiler),
React 19.3, TanStack Query 5, Prisma 7 with `@prisma/adapter-pg`, Postgres 18,
Better Auth, Bun, Railway. Runtime versions are pinned in `mise.toml`.

Directory-specific rules live in nested files — read the one for the directory
you are working in:

- `app/api/AGENTS.md` — route handler guard order, bounded bodies, proxy matcher
- `lib/contracts/recompute/AGENTS.md` — rebate accrual engine: ledger rows,
  true-ups, windows, spend basis, recompute triggers
- `lib/purchase-orders/AGENTS.md` — PO line contract links, product search,
  status flow, vendor acknowledge and fulfil
- `lib/invoices/AGENTS.md` — invoice validation, units, PO quantity,
  duplicates, void, vendor pricing gate
- `tests/AGENTS.md` — how each suite runs, scenario suite, remote mode

## Where design context lives

**The graphify knowledge graph is the source of truth for "why is this built
this way."** There is no `docs/` directory and no spec files.

```bash
/graphify query "<question>"        # ask the graph
```

Human-readable summary: `graphify-out/GRAPH_REPORT.md`. `graphify-out/` is
generated and gitignored, so a fresh clone or worktree does not have it — use
the copy in the main checkout. The graph records the commit it was built from;
if it looks stale, `graphify update .` (no API cost). Do not write or cite
`docs/...` paths; they don't exist.

For "what does this code do," read the code. For "what is the current API of
library X," use `/fresh-docs <lib>` rather than answering from memory.

## Commands

```bash
bun dev                  # dev server (Turbopack, :3000)
bun run build            # prisma generate + next build + standalone postbuild
docker compose up -d     # local Postgres 18 (host port 5435 → 5432)
bun run db:push          # push schema
bun run db:migrate       # prisma migrate dev (create a migration)
ALLOW_SEED=1 bun run db:seed  # wipe + seed demo data + qa sanity check; refused without ALLOW_SEED=1 unless the DB is local with a test/e2e/tmp name part (tests/AGENTS.md → Seeding)
bun scripts/check-migration-order.ts origin/dev  # new migrations must sort after dev's newest (CI runs it on PRs into dev)
bun run db:studio        # Prisma Studio
bun run lint             # oxlint
bun run lint:ci          # oxlint --deny-warnings — must be clean
bun run test:unit        # vitest (excludes *.integration.test.ts)
bun run test:integration # vitest integration (RUN_INTEGRATION=1; Docker, and writes to the local DB)
bun run test:e2e         # playwright e2e, local dev server
bun run test:e2e:dev     # playwright e2e against the Railway dev environment
E2E_REAL_AI=1 bun run test:e2e   # also run @real-ai specs — real Claude calls, costs credits
bun run test:visual      # playwright visual
bun scripts/eval-column-mapping.ts        # Sonnet vs Jev vs local header matching
bun scripts/eval-contract-extraction.ts   # per-model extraction accuracy; CHECK=1 scores the Jev cross-check
bun scripts/eval-chunk-jev.ts             # chunked path: Jev chunk gate + per-chunk check; DRY=1 makes no API calls
```

The authoritative `DATABASE_URL` is in `.env` — trust it over any value
written down here. Port 5435 is deliberate; 5432 is usually taken.

Primary demo facility is **"Lighthouse Surgical Center"** (secondary:
"Lighthouse Community Hospital" — easy to confuse). Match by `name`, never a
hard-coded cuid: IDs regenerate on every `bun run db:seed`.

## Verify checklist

Run all of these before saying "ship it":

1. `bunx tsc --noEmit` → 0 errors
2. `bun run lint:ci` → 0 errors, 0 warnings
3. `bunx vitest run --exclude '**/.claude/**' --exclude '**/.worktrees/**'` → green
4. `rm -rf .next && bun run dev` → smoke the surfaces you touched through the
   Playwright MCP (`.mcp.json`, server `playwright`): sign in, click through,
   read the accessibility snapshot, check console errors. Do not use the Chrome
   extension tools or hand-written Playwright scripts for this.
5. `bun run test:e2e && bun run test:visual` → both Playwright projects green.
   The Playwright-started dev server points `ANTHROPIC_BASE_URL` at a dead
   port and `@real-ai` specs are skipped, so the default run spends no API
   credits. Use `E2E_REAL_AI=1` only when you changed an AI path, and never
   repeat it for unrelated fixes. A dev server you started yourself is reused
   with its real key — stop it first.
   Set `PORT` (plus `BETTER_AUTH_URL` / `NEXT_PUBLIC_SITE_URL` to match) when
   3000 is taken or when running in parallel with another checkout.

`bun dev` runs `scripts/clear-stale-dev-cache.ts` first: when the set of
`"use server"` files has changed since the last run (a rename or delete), it
clears `.next/dev` so Turbopack can't serve a stale action id
(`Server Action '<hash>' was not found on the server`). If that error still
appears after a clean `.next`, a client bundle is importing a removed
server-action export — grep for the name.

Next's `next dev` agent-rules block is disabled (`agentRules: false` in
`next.config.ts`); this file is hand-maintained. Version-specific Next
guidance lives in `node_modules/next/dist/docs/` — read it before writing
framework code.

## Hard rules

These caused real production incidents. Most are enforced by a scanner test
(`lib/actions/__tests__/`, `tests/uploads/`) — if one fails, fix the code,
never the test.

- **Tenant isolation is the #1 invariant.** Every server action or API route
  taking a client-supplied id must scope it to the caller's own facility or
  vendor — `contractOwnershipWhere` / `contractsOwnedByFacility`
  (`lib/actions/contracts-auth.ts`), `contractsOwnedByVendor`
  (`lib/actions/contracts-vendor-auth.ts`). Guarded by
  `server-action-auth-scope-scanner.test.ts`. When it flags a bare
  `where: { id }`, add a real ownership check — never an allowlist comment
  exempting it. When composing an ownership helper that returns an `OR` with
  another `OR`, put both under `AND`; spreading them lets the second `OR`
  replace the ownership scope.
  - **New facility links stay inside the caller's assignment.** A contract
    create or update that adds a facility calls
    `assertFacilitiesLinkableByCaller(facility, requested, alreadyLinked)`
    (`lib/contracts/health-system-facilities.ts`): every added facility must be
    in the caller's health system and in `getCallerFacilityIds()` — the
    caller's assigned facilities, or the whole health system for the `super`
    tier. Links that already exist are not re-checked.
- **Vendor divisions are a second tenant boundary inside a vendor.** A
  contract with a `vendorDivisionId` is visible only to that division's
  members; a contract with none is visible to everyone at the vendor.
  - **Gate with `requireVendorDivisionScope()`**
    (`lib/divisions/caller-divisions.ts`) instead of `requireVendor()` in any
    vendor action that reads contracts, submissions, vendor COG, invoices or
    alerts, and pass its `divisionIds` to every helper. `undefined` means
    unrestricted (`super` tier, or the vendor has no divisions); an array —
    possibly empty — restricts the caller to those divisions plus undivisioned
    contracts. Never pass a literal `undefined` or drop the argument.
  - **`contractsOwnedByVendor(vendorId, divisionIds)`** /
    `contractOwnershipWhereVendor(id, …)` are the *wide* scope: contracts where
    the vendor is primary (`vendorId`) or a grouped secondary
    (`additionalVendorIds`), filtered to the caller's divisions. A contract the
    vendor is only secondary on is not division-filtered — the division
    belongs to the primary vendor.
  - **Grouped secondary vendors get list visibility only**: identifying
    fields such as name, number, status, dates and facility, plus counts.
    Financial detail, money totals, renewals, documents, alerts and free text
    are primary-only — use `contractsPrimaryOwnedByVendor`,
    `primaryContractOwnershipWhereVendor`, or
    `optionalPrimaryContractVisibleWhere` for a child row with an optional
    `contractId`. `getVendorContracts` nulls `totalValue` on non-primary rows
    (`financialsRestricted`), and the list, recent-contracts and search UIs
    show those rows with a lock instead of a link.
  - **POs and invoices.** A vendor's PO list rows use
    `optionalContractVisibleWhere` with `purchaseOrderLinesVisibleWhere`
    (identifying fields and counts only). Anything with money or lines —
    amounts, the hero total, the detail, type, acknowledge and fulfil — goes
    through `purchaseOrderPrimaryVisibleWhere`, which also requires every
    line's contract to be primary-owned or empty, because the header contract
    is empty on a multi-contract PO. Vendor invoice reads filter with
    `invoiceDivisionVisibleWhere`, select `VENDOR_INVOICE_SELECT` and pass the
    rows through `gateVendorInvoicePricing` (`lib/invoices/vendor-rows.ts`):
    contract-derived fields are returned only when the invoice is validated
    and every line has a `pricingContractId` that is a contract the caller is
    primary on and can see by division; otherwise they are null (details in
    `lib/invoices/AGENTS.md`).
  - **Contract URLs.** `proxy.ts` answers 404 to a full-document GET of
    `/vendor/contracts/:id`, `…/:id/edit`, `…/pending/:id` or
    `…/pending/:id/edit` the caller cannot see (`lib/vendor/contract-route-visibility.ts`:
    `primaryContractOwnershipWhereVendor` for a contract,
    `pendingContractDivisionVisibleWhere` for a submission), because with
    Cache Components only the proxy can set a request-time 404. It skips
    server actions, RSC and prefetch requests (`isDocumentNavigation`) and
    lets the request through when the lookup throws or the session has no
    vendor membership, so it is not the
    boundary: the pages (`notFound()`) and every action still scope by
    themselves.
  - **Audit lines on a grouped contract.** The primary vendor's Calculations
    audit (`getVendorRebateCalculationAudit`) lists every COG line matched to
    its own contract at the contract's participating facilities, including
    lines bought from the grouped secondary vendors: they drive its rebate.
    Lines not matched to that contract are never shown, and the query is
    capped (most recent 5,000). The vendor audit, the vendor Calculations
    tab's tier progress and vendor tier alerts are on contract-tagged
    purchases (`spendBasis: "contract"`) and say so ("contract-tagged
    purchases"), so they can read lower than the facility's figures for the
    same contract, which are on the accrual basis (below).
  - **Other shapes:** `vendorAlertScope(vendorId, divisionIds)`
    (`lib/alerts/vendor-alert-scope.ts`) for alerts — spread it into `AND`; it
    keeps vendor-portal alerts whose contract, if any, is primary-visible and
    whose `vendor_division_id` is empty or one of the caller's, and drops
    proposal alerts;
    `pendingContractDivisionVisibleWhere` for submissions;
    `vendorCogScopedByDivisions` for vendor COG;
    `contractDivisionVisibleSql(alias, vendorId, divisionIds)` interpolated
    into any raw SQL that reads `contract`, `contract_pricing` or
    `pricing_file` by vendor.
  - **Division writes.** A submission's division comes from
    `resolveSubmissionDivision` (`lib/divisions/submission-division.ts`): one
    membership is used automatically, several require a choice, a division the
    caller is not in is refused; approval copies it to the contract.
    `setContractVendorDivision` lets a restricted user move a contract only
    into one of their own divisions and never clear it. Deleting a division
    goes through `assertDivisionsDeletable` (`lib/divisions/delete-guard.ts`),
    which refuses while contracts or submissions still point at it; editing a
    division keeps its id.
  - Guarded by `vendor-division-scope-scanner.test.ts`. It flags a vendor-side
    read that bypasses the helpers or hand-rolls the ownership filter. Each
    wide-helper call is checked against `WIDE_SITE_ALLOWLIST`, keyed by file,
    function and the query's shape (model, operation, selected fields), so
    adding a field to an allowlisted query re-flags it — switch to a primary
    helper rather than editing the key, unless the new field is safe for a
    secondary vendor. Raw SQL is parsed too: vendor-keyed SQL without
    `contractDivisionVisibleSql`, an aggregate over contracts matched through
    `ANY("additionalVendorIds")` outside `RAW_AGGREGATE_ALLOWLIST`,
    `$queryRawUnsafe` / `$executeRawUnsafe` with a non-literal string, and a
    bare imported `sql` tag all fail. Stale allowlist entries fail as well.
- **Vendor-reachable actions never return raw error text.** An exported
  server action a vendor can call (it, or a same-file helper, calls
  `requireVendor`, `requireVendorDivisionScope`, `requireAuth`,
  `requireContractScope` or `resolveCallerTenant`) returns
  `failAction(tag, err, fallback, ctx)` after `unstable_rethrow(err)`, and
  throws `UserFacingError` (or a subclass such as `InvoiceActionError`) for a
  message the user should see. `toSafeResult`, `humanizeActionError` and
  `error: err.message` are for facility- and admin-only actions. Guarded by
  `vendor-error-text-scanner.test.ts`.
- **Auth gates:** `requireFacility()` / `requireVendor()` / `requireAdmin()`
  from `@/lib/actions/auth`. Never raw session checks. Mutating actions also
  gate on `requireCanMutate()` (`lib/actions/auth-permissions.ts`) — the
  read-only `user` access tier must be blocked
  (`read-only-mutation-guard-scanner.test.ts`). Route handlers use the JSON
  gates in `lib/api/import-route-auth.ts` instead — see `app/api/AGENTS.md`.
  - **No account enumeration.** `requestPasswordReset` and
    `resendVerificationEmail` (`lib/actions/auth.ts`) answer `"sent"` or
    `"rate_limited"` (`AuthEmailRequestStatus`) whether or not the account
    exists or the email went out; a delivery failure is logged without the
    address (`auth-email-enumeration.test.ts`). Auth emails go through
    `deliverAuthEmail` (`lib/emails/auth-delivery.ts`), which records failures
    in a per-request store (`trackEmailDelivery`) because better-auth swallows
    callback errors. Only an authenticated caller's invite reports
    `EMAIL_NOT_SENT`.
- **In a `"use server"` file, every export must be an async function.** A
  local `export type { X }` clause (no `from`) is NOT erased by Turbopack's
  prod transform — it emits `registerServerReference(X, …)`, throws
  `ReferenceError` at module load, and kills *every* action in the file.
  Dev works; prod doesn't. The from-form (`export type { X } from "…"`) is
  fine. Guarded by `use-server-async-export-scanner.test.ts`.
- **No `any`.** Strict mode is on.
- **No comments in code files.** Write code bare — no explanatory, narrative
  or section comments. The only comments allowed are single-line functional
  ones written at the start of the comment: lint/TypeScript directives
  (`eslint-*`, `oxlint-*`, `biome-ignore`, `prettier-ignore`,
  `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `@vitest-environment`,
  `@jsxImportSource`, `/*#__PURE__*/`, `webpackIgnore`, `turbopackIgnore`,
  `/// <reference …>`) and scanner markers the tests read
  (`auth-scope-scanner-skip:`, `read-only-guard-skip:`,
  `schema-scanner-skip:`, `redirect-swallow-skip`). Guarded by
  `lib/__tests__/no-comments-scanner.test.ts` over every tracked
  `.ts/.tsx/.mts/.cts/.js/.jsx/.mjs/.cjs/.css` file and the `.sh` files
  under `scripts/` (heredoc bodies excepted);
  the allowlist lives in `tests/support/source-comments.ts` and
  `bun scripts/strip-comments.ts <file>` removes the rest. Out of scope:
  `prisma/migrations/` (never edit an applied migration — its checksum is
  recorded, and Prisma-generated `--` comments stay), `lib/generated/`,
  Markdown, config files and `prisma/schema.prisma`.
- **Request bodies are capped at 10MB** for server actions and proxied routes
  (`serverActions.bodySizeLimit` and `proxyClientMaxBodySize` in
  `next.config.ts`; they must stay equal and ≤ 10MB). Anything larger goes
  through a route handler that reads with `lib/api/bounded-body.ts` — never
  raise the limits. Guarded by `tests/uploads/request-body-limits-scanner.test.ts`.
- **TypeScript 7 needs next ≥ 16.3.0.** TS 7 removed the JS compiler API;
  from 16.3.0 `next build` type-checks through the local `tsc` CLI by default,
  so no flag is needed. Downgrading next below 16.3.0, or setting
  `experimental.useTypeScriptCli: false`, makes `next build` die with a silent
  SIGSEGV and zero diagnostics. Scripts that need the compiler API import
  `@typescript/typescript6`, never `typescript`. Guarded by
  `typescript-version-pairing.test.ts`.

## Conventions

### Data and business logic

- **Prisma client:** `import { prisma } from "@/lib/db"`. Never construct one.
  The pool is configured there: `DATABASE_POOL_MAX` (default 15), a 30s
  `statement_timeout` (`DATABASE_STATEMENT_TIMEOUT_MS`), 10s connect and 30s
  idle timeouts. A transaction that legitimately runs long (bulk import,
  carve-out population) calls `raiseStatementTimeout(tx)`
  (`lib/db-statement-timeout.ts`) as its first statement — it raises the
  timeout for that transaction only. Queries over 200ms are logged as
  `[prisma:slow-query]` with the SQL text and no parameters; keep it that way
  (parameters carry PHI). The client is cached on `globalThis` in every
  environment, production included, so the proxy and the app share one
  client and one pool per process; don't make that caching dev-only.
- **Multi-write server-action sequences run in `prisma.$transaction`** using
  `tx`, not `prisma`.
- **User-facing failures are returned, not thrown.** Production redacts a
  thrown server-action message to a digest, so an action whose failure the
  user must read returns `SafeResult` (`{ ok: false, error, code? }`,
  `lib/actions/safe-result.ts`): wrap it in `toSafeResult(label, ctx, fn)`,
  which returns the message of whatever was thrown (Prisma errors reduced to
  a code), or catch with `failAction` (`lib/action-result.ts`), which passes
  through only a `UserFacingError`, zod or access-denied message and logs
  anything else behind a fixed fallback. In a vendor action, throw only
  messages a vendor may read inside `toSafeResult`, or use `failAction`.
  Clients unwrap it with `useToastMutation`
  (`hooks/use-toast-mutation.ts`), which also hides the opaque prod digest.
- **Contract lifecycle status goes through `lib/contracts/lifecycle-status.ts`.**
  The stored `Contract.status` lags the dates, so never filter a contract
  query on `status: "active"` or `status: { in: ["active", "expiring"] }`
  directly:
  - display reads (lists, counts, KPIs) use `inForceContractWhere()` or
    `effectiveStatusWhere(status)`; in memory, `effectiveContractStatus` /
    `isContractInForce` / `contractLifecycleBucket`;
  - matching and accrual engines use `engineEligibleContractWhere()` (active,
    expiring, expired) and keep their own per-row date scope, so an expired
    contract keeps its historical matches and accruals;
    `engineEligibleContractOnDateWhere(date)` for a point-in-time lookup;
  - the COG matcher (facility and vendor COG re-match, its pricing-file and
    vendor+date cascade, and the vendor sets the Match Pricing / Re-run match
    buttons, the COG page and the purchase-compliance report read) uses
    `cogMatchContractWhere()` / `isCogMatchContract`: stored active or
    expiring, plus stored expired only when its `expirationDate` has passed.
    This gives the pre-Dec-1 result now that `expireContracts()` advances the
    stored status: a contract the cron expired keeps its in-term matches (the
    matcher's per-row date check still requires each purchase inside the
    term), while a contract set to expired by hand before its end date
    matches nothing. Compose it under `AND`; it is an `OR`.

  Stored status is advanced by `expireContracts()`
  (`lib/contracts/expire-contracts.ts`), which runs at the start of
  `/api/cron/synthesize-alerts`. It only moves forward (active → expiring →
  expired) and never sets a stored `expiring` contract back to `active`;
  in memory and in `effectiveStatusWhere("expiring")` a stored `expiring`
  contract stays expiring until it lapses, whatever its days left. Guarded by
  `contract-stored-status-scanner.test.ts`.
  - **Expiring windows are per surface** (all in `lifecycle-status.ts`, no
    bare literals: `expiring-window-literal-scanner.test.ts`): the lifecycle
    buckets and the dashboard use `CONTRACT_EXPIRING_WINDOW_DAYS` (90); the
    facility contracts hero's "expiring soon" uses
    `CONTRACTS_HERO_EXPIRING_WINDOW_DAYS` (30); the Compare tab's badge is
    `isCompareExpiringSoon` (0 < days < 180,
    `COMPARE_EXPIRING_SOON_WINDOW_DAYS`); the facility `expiring_contract`
    alert window follows the facility members' saved settings
    (`resolveExpiringWindowDays`, `lib/alerts/expiring-window.ts`: the
    largest of their positive `expirationAlertDays` and reminder days, capped at
    365; 90 when no member has settings).
    Renewal reminders offer 180, 90 and 30 days (default all three), and the
    facility settings keep the urgent `expirationAlertDays` field. Reading the
    settings never writes: a user with no row gets the defaults in memory, and
    the row is created only by a save, which gates on `requireCanMutate()`.
- **Canonical reducers.** Every business metric — rebates earned/collected,
  COG in-term-scope spend, vendor compliance, market share, per-supply rebate
  attribution, CPT reimbursement backfill — has exactly ONE helper that owns
  the filter, and every surface calls it. Parallel hand-rolled reducers on the
  same invariant have silently disagreed in production more than once. Before
  writing a reducer, check whether a helper already owns that number:
  `/graphify query "canonical helper for <metric>"`, or look for a
  `*-filter.ts` in `lib/contracts/`. Most are pinned by a parity test.
  - **Case ↔ payor-contract compatibility** is owned by
    `lib/case-costing/payor-compatibility.ts` (`casePayorProfile`,
    `compatiblePayorContracts`, `casesCompatibleWithPayorContract`). A case
    with no stored reimbursement is priced only from contracts its
    `payorClass` is compatible with: blank/unknown and self-pay get none;
    commercial and workers' comp use their own class (name-matched
    contracts first, else the class pool); Medicare needs a Medicare
    Advantage marker or a name match to an MA contract; Medicaid needs a
    managed marker or a name match to a managed-Medicaid contract; anything
    else prices only by name match. `resolveCaseReimbursement` and the
    single-contract margin surfaces both go through it, and every
    `resolveCaseReimbursement` call passes `payorClass` and `payorContractId`
    (`payor-rate-loader-scanner.test.ts`).
    - **Explicit link.** `Case.payorContractId` (nullable, `onDelete:
      SetNull`) names the case's payor contract; `Case.payorLinkSource`
      (`import` / `manual` / `backfill`) says who set it. One resolver,
      `payorContractsForCase(facilityContracts, { payorClass,
      payorContractId })`, owns the order, and both the rate schedule
      (`compatibleContractIds`) and `casesCompatibleWithPayorContract` call
      it:
      1. a stored reimbursement above zero wins over everything;
      2. a link to a contract in the facility's rate-eligible list prices the
         case from that contract only — no rate for the CPT, or a surgery
         date outside the contract's term, is $0, never a fall back to the
         pool — and the case counts toward that contract alone on the
         single-contract surfaces, whatever its `payorClass` says (and only
         while its surgery date is inside the term, like every case there);
      3. a link that is not in that list (another facility's contract, a
         deleted one, a status that is not rate-eligible) is ignored and the
         `payorClass` heuristic below applies;
      4. a null link is the `payorClass` heuristic, unchanged.

      Validity is decided against the list the schedule was built with
      (`linkedPayorContract`), never by a query at pricing time. Select
      `payorContractId` in every case query that feeds pricing and pass it
      beside `payorClass`; the scanner fails a call that omits either. The
      only writer today is `setCasePayorContract`
      (`lib/actions/case-costing/payor-link.ts`): it scopes the case and the
      contract to the caller's facility, sets the source to `manual` (null
      when clearing) and audits the change. It refuses a contract that is
      not rate-eligible (`payorRateEligibleContractWhere`) and one whose
      term does not contain the case's surgery date
      (`payorContractTermContains`), so a new manual link is rate-eligible
      and in term on the day it is made. It still prices $0 when the
      contract has no rate for any of the case's CPTs. Imports do not set
      the link yet.

      A later contract edit can strand a link. `updateFacilityPayorContract`
      and the admin `updatePayorContract` count, after a change to the term
      or the status, every case linked to the contract that is out of term
      (left off the contract's card; $0 unless it has a stored
      reimbursement) or on a status that is not rate-eligible (the link is
      ignored and the `payorClass` heuristic applies) with
      `countStrandedPayorLinks` (`lib/case-costing/stranded-payor-links.ts`),
      return it as `strandedPayorLinks`, and write it to the audit log. The
      count is the state after the edit, not what the edit changed, so the
      toast says "N linked cases are outside the contract's term" and never
      "now". The client calls `warnStrandedPayorLinks("<action label>",
      result)` (`hooks/stranded-payor-links-toast.ts`), which shows a
      warning toast. A new caller must do both halves. The payor margin
      card's `linkedOutOfTermCases` is the same set through the same
      `strandedPayorLinks` function.

      Every transaction that links a case to a payor contract, or edits,
      moves or deletes one, first takes the row lock with
      `lockPayorContractRow(tx, { id, facilityId? })`
      (`lib/case-costing/payor-contract-writes.ts`, `SELECT … FOR UPDATE`;
      facility actions pass their `facilityId`) and only then reads and
      validates. That is what keeps a link written while an admin moves the
      contract from pointing across facilities: without the lock the move's
      `case.updateMany` can run before the link commits.

      `payorContractId IS NULL` is the source of truth for "unlinked".
      `payorLinkSource` means something only while the id is set; never
      query or branch on the source alone. Every write that clears the id
      clears the source with it: deleting a payor contract (facility and
      admin actions) and moving one to another facility
      (`assignPayorContractToFacility`, for the old facility's cases) run
      `case.updateMany` to null both in the same transaction as the delete
      or move. The foreign key's `SET NULL` is only the backstop for a
      delete that bypasses those actions, and it leaves the source behind.
    - **Single-contract surfaces price through the same resolver.** The
      payor margin card (`getPayorContractMarginSummary`) and the margin
      calculator (`calculatePayorMargins`) filter with
      `casesCompatibleWithPayorContract`, keep only the cases whose surgery
      date is inside the contract's term (`payorContractTermContains`), and
      price every remaining case with `resolveCaseReimbursement` on the
      single-contract schedule from `loadPayorContractRateSchedule`: stored
      reimbursement first, then the contract's in-term rates for the primary
      and procedure CPTs under its multiple-procedure rule (below). A case
      outside the term is on neither surface,
      whether or not it has a stored reimbursement: the contract did not
      cover it. A case is "priced" when that amount is above zero
      (`pricedCases`; it may come from a stored reimbursement, not a CPT
      rate), and the margin and margin % are `pricedCaseMargin` over the
      same list, so one contract shows the same priced count, total and
      margin on both, and each case is priced the same on every surface.
      Per-contract totals do not sum to the facility total: a pooled case
      counts on every compatible contract, and a case outside every
      compatible contract's term counts on none. Never call `rateAsOf` from
      an action.
    - **Multiple-procedure pricing.** `PayorContract.multiProcedureRule` is
      one shape, `{ primaryPercent, secondaryPercent, additionalPercent |
      null }`, each 0–100 (`multiProcedureRuleSchema`,
      `lib/validators/payor-contracts.ts`); `{}` means the contract has no
      rule. Read it only through `parseMultiProcedureRule`
      (`lib/case-costing/multi-procedure-rule.ts`), which returns `null` for
      `{}` or anything unreadable and still reads the two legacy shapes
      (`{ primary, secondary }`, `{ reductionPercent, appliesTo:
      "secondary" }`); write it with `multiProcedureRuleToJson`. The facility
      and admin create/update actions accept `multiProcedureRule` (`null`
      clears it), and the extraction's `multiProcedureRules` pre-fills the
      facility form. `resolveCaseReimbursement` prices each allowed contract
      on its own: `rateAsOf` for every distinct CPT on the case (primary and
      procedures together) against that contract's rates, ranked highest
      first, then `multiProcedurePayable` — with a rule, first × primary %,
      second × secondary %, the rest × additional % (secondary % when null),
      each line rounded to the cent; with no rule, the highest rate alone.
      Two contracts' rates are never mixed. Which contract's amount the
      case gets depends on whether the allowed contracts are the same payor:
      - Contracts of the same payor (`sameContractPayor`: same `payorType`
        and `payorNameMatches` on their names; on the schedule,
        `CptRateSchedule.samePayor(idA, idB)`) are a duplicate or a renewal.
        The more current one for the case replaces the other, even when it
        pays less — a renewal with lower rates replaces the old contract,
        and a dated schedule beats an undated copy. Only when dating cannot
        decide (nothing dates either one, the same dates, no surgery date)
        does the higher amount win. A contract with no rate for the case
        never wins.
        - **Term start decides first; rate dates only break a tie**
          (`isMoreCurrent`). The contract with the later term start
          (`effectiveDate`) is the more current one, whichever CPTs the
          case carries, so an evergreen contract amended in place never
          outranks its renewal for some codes and not others. Rate dates
          are compared only when the term starts are equal. A contract
          with no term start is placed by its rate date instead.
        - **A rate's date** is its `effectiveDate`, or its contract's term
          start when the rate has none, and never earlier than the term
          start. A rate that is not yet in effect on the surgery date (the
          fallback to the contract's earliest rate) counts from the term
          start too, so a renewal whose first rate starts a few weeks into
          its term is not left undated. A rate with no date on a contract
          with no term start stays undated.
        - **A contract's rate date for a case** is the oldest of the dates
          of the rates it prices that case with (undated rates are left
          out). One code amended later does not make a contract current
          for a case that also uses its older rates.
        - **Same-payor matching is pairwise, and a drop is final.** A
          generic name ("Blue Cross Blue Shield") matches each state plan,
          while two state plans do not match each other. A contract is
          dropped when any same-payor contract priced for the case is more
          current — including one that is itself dropped by a third
          (`standingContracts`). The result does not depend on the order
          of the contracts, and adding a newer contract can only drop
          more, never bring a dropped one back. The highest amount among
          the contracts left wins. Do not bring back a union-find grouping
          or a "dropped only by a survivor" rule.
      - Across different payors pooled by class, the highest amount wins.
      - A rule set on only one of two same-payor contracts therefore applies
        exactly when that contract is the one in effect for the surgery
        date. When dating cannot decide, the ruled contract wins only if it
        pays more. Set the rule on both contracts of a renewal pair, or
        expire the old one.
      - The single-contract cards each price a pooled case from their own
        contract, so their totals overlap on pooled cases and do not sum to
        the facility total; the facility-wide surfaces price each case once.

      The rule lives on `CptRateSchedule.multiProcedureRules`, filled from
      `payorRateContractSelect`, so every surface gets it from the schedule
      and none reads the column itself. `primaryPercent` must be above 0 —
      the schema and the form refuse it and the parser ignores a stored
      one, so a 0/0 rule can never price a contract's cases at $0. The
      facility upload form takes the extracted rule through
      `multiProcedureRuleFromExtraction`: percents as given, a rule returned
      as fractions (primary ≤ 1) converted, anything else dropped; a
      re-extract with no rule clears the inputs. Decisions:
      - Rank is by rate, not by `primaryCptCode`. The imported primary is
        often not the main procedure (C9290 is the "primary" on every case
        that carries it).
      - A CPT counts once per case however often it is listed. The data has
        no units or modifier (-50, -51, -59), and the primary is repeated in
        the procedure list on every case, so a repeat cannot be told from a
        bilateral procedure. Bilateral cases are under-priced until a units
        or modifier field exists.
      - Add-on and drug codes are not exempt from the reduction and are
        ranked like any other rated code. Nothing identifies them: case
        procedures and rate rows carry a bare code, the AMA add-on list is
        not range-shaped, and the HCPCS letter prefix that would catch
        C9290 (a drug) also catches S2118 and G0260, which are whole
        procedures here. For the same reason a case whose only rated code is
        an add-on or drug code still counts as priced at that rate; no
        add-on-only rule exists. Do not add a prefix or range heuristic —
        an explicit per-rate flag is the way to do it.
    - **No surface shows the stored reimbursement alone.**
      `Case.totalReimbursement` is only the resolver's first input and
      `Case.margin` is never displayed. Every reader — the case list and
      detail (`getCases`, `getCase`), the costing report, the payor-mix
      card's reimbursement by payor (`getFacilityPayorMix`), the
      scorecards, true margin — loads `loadPayorRateSchedule` and calls
      `resolveCaseReimbursement`. The scanner works per function: one that
      selects or aggregates `totalReimbursement` (through any client name
      or a nested `case` / `cases` relation), or loads a full case row and
      reads the field, must call the resolver itself or a helper in the
      same file that does. The same holds for a function that uses a
      top-level select constant naming the column, destructures it off a
      full-row load, filters, sorts, groups or counts on it (a `where` or
      `orderBy`, on `case.count` too), or returns or spreads a full case
      row to its caller without naming the field — returned directly, in
      an object (`{ rows }`, `{ cases: rows }`), spread, or handed to a
      helper — reads it with bracket access, or uses a select constant
      imported from another file. Raw SQL reading the
      stored reimbursement or margin off `case_record` fails too, and so
      does a `payorContract` update or delete, or a case write that sets a
      link, in a function that has not called `lockPayorContractRow`
      first. The lock rule covers `case.create` / `createMany` as well as
      the updates, and a write whose `data` is a variable or a spread is
      checked against the whole function and the same-file helpers it
      calls (rows built in a helper, `data: buildPatch(...)`). A relation
      `payorContract: { connect }` counts as a link, and so do the
      `create` and `update` halves of `case.upsert`. An import that starts
      setting links must lock first. Each rule has a self-test in the
      scanner.
    - **Every reimbursement figure says how it was priced.**
      `resolveCaseReimbursement` returns `{ amount, basis, payorContractId }`
      (`CaseReimbursement`), never a bare number. `basis`
      (`ReimbursementBasis`, `lib/case-costing/reimbursement-basis.ts`) is
      `stored` (the case's own stored reimbursement), `linked` (a valid
      `payorContractId`), `name_matched` (a contract matched to the case's
      payor by name), `pooled` (the class-pool fallback: no link and no
      name-matched contract, so another payor's contract prices the case)
      or `none` (unpriced; the amount is 0 and the contract id is null).
      A payor name that matches contracts of two different payors (a case
      marked "Blue Cross Blue Shield" with a Texas and an Ohio plan on
      file, which are not `sameContractPayor`) cannot say which plan is
      the case's own, so that selection is `pooled` too, not
      `name_matched`; a name that matches one payor's contracts, however
      many, is `name_matched`.
      `payorContractId` is the contract whose amount won, null for `stored`
      and `none`.
      - The basis is the selection itself, not a second guess:
        `payorContractSelectionForCase` (`payor-compatibility.ts`) returns
        the allowed contracts together with how they were chosen,
        `payorContractsForCase` is its contract list, and the schedule
        exposes it as `contractSelection(c)` (`compatibleContractIds` is its
        id set). Never derive a basis from `payorClass` or a name
        comparison outside that function, and never write a basis literal
        in an action or component.
      - **Contracted** is `stored`, `linked` and `name_matched`;
        **estimated** is `pooled`; **unpriced** is an amount of 0
        (`reimbursementBasisKind`).
      - **One reducer:** `reimbursementBasisSplit`
        (`lib/case-costing/priced-margin.ts`) sums contracted, estimated and
        unpriced amounts, spend and counts, and the contracted-only margin
        %. `pricedCaseMargin` is built on it and carries it as `split`, so
        `PricedMarginCase` requires `reimbursementBasis` and a surface
        cannot total reimbursement without it. `reimbursementBasisCounts`
        counts priced cases per basis for the single-contract surfaces.
        Pass the resolver's result on with `pricedCaseFields(...)`; a call
        that keeps `.amount` and drops the basis fails the scanner.
      - **Display rule.** Wherever a reimbursement total or a margin is
        shown and any case in it is estimated, the surface shows the split:
        the headline is `reimbursementHeadline` ("$1.31M — $494K contracted
        · $813K estimated"), a secondary line is `reimbursementSplitNote`,
        a coverage label adds `estimatedCoverageSuffix` ("90 of 674 cases
        priced · 57 estimated"), and a per-case row carries
        `ReimbursementBasisBadge` ("estimated from <contract name>";
        `components/facility/case-costing/reimbursement-basis.tsx`). Margin
        % stays measured on all priced cases; `contractedMarginNote` prints
        the contracted-only margin % beside it. With nothing estimated the
        surface reads exactly as it did before the split existed: the
        helpers return nothing, the "Reimbursement …" lines, the scorecard
        table's Reimbursement column (`surgeonScorecardColumnsFor`) and the
        PDF's contracted / estimated rows and columns
        (`surgeonScorecardSummaryRows`, `surgeonScorecardTable`) are not
        rendered. Gate a new line on the estimated count, not on the
        priced count. Format
        through `lib/case-costing/reimbursement-display.ts`; do not rebuild
        the strings or add contracted and estimated by hand.
      - The single-contract card and calculator report `basisCounts`,
        `contractedReimbursement`, `estimatedReimbursement` and the
        contracted-only margin: a pooled case there is another payor's case
        priced from this contract. Payor mix reports the estimate per
        class (`estimatedReimbursementByPayor`).
      - **The split is facility-internal.** How much of a facility's
        revenue comes from payors it has no contract with never reaches a
        vendor: `getFacilityCurrentStateForVendor` returns the total and
        the priced count only, and the vendor screen passes no `estimate`
        to the shared revenue field. Do not add basis, contracted or
        estimated fields to a vendor action.
      - Pinned by `case-reimbursement-payor-parity.test.ts` (every surface
        returns the same contracted and estimated totals and counts) and
        `case-costing-priced-margin.test.ts` (every UI surface prints the
        split through the helpers).
    - **Payor mix follows the link.** `casePayorMixClass(facilityContracts,
      { payorClass, payorContractId })` returns the linked contract's type
      mapped by `payorMixClassForContractType` (commercial → commercial,
      medicare_advantage → medicare, medicaid_managed → medicaid,
      workers_comp → workers_comp) when the link is valid, else
      `classifyPayorClass(payorClass)`. The surgeon scorecards and the
      payor-mix card call it with the facility's rate-eligible contracts
      (`schedule.contracts` or `loadPayorContractIdentities`); nothing
      outside `lib/case-costing/` calls `classifyPayorClass` directly
      (scanner-enforced).
    - `classifyPayorClass` (`lib/case-costing/payor-mix.ts`) is the one
      classifier, shared with payor-mix scoring. `medicaid` and `medicare`
      match as substrings (glued spellings such as "MedicareComplete" and
      "BlueMedicare HMO" must keep classifying); every other rule matches
      whole words on `canonicalizePayorWords`. Order: Medicaid words, Medicare
      words (MCR, MAPD, "Gold Plus", "Senior Advantage"), MA shorthand,
      workers' comp, self-pay, Marketplace/Exchange products (commercial),
      managed-Medicaid brands, commercial words and brands, else `other`.
    - Bare "MA" is `other` — in several states it means Medical Assistance,
      and after a payor name it is usually the Massachusetts suffix. A
      whole-word MA counts as Medicare Advantage only directly before a plan
      token ("MA PPO", `ma (hmo|ppo|pffs|snp)`; "PPO MA" does not count) or
      beside a brand on the explicit list Humana, Aetna, UHC/United*, Cigna,
      Wellcare ("Humana MA"). It never counts after "of", with a Blue plan
      (Blue Cross/Shield, BCBS*), Anthem, Tufts or Harvard Pilgrim, or with a
      managed-Medicaid brand, so "BCBS of MA HMO" and "Anthem MA" stay
      commercial (`isMedicareAdvantageShorthand`). MAPD is always Medicare.
    - A plan token marks a Medicare case as Medicare Advantage only when it
      follows the Medicare word with no commercial brand in between, and
      never when the text says supplement, supp, medigap or secondary — so
      "Medicare Supplement PPO", "Medicare/Aetna PPO" and "PPO - Medicare"
      do not pool MA contracts.
    - Managed-Medicaid brands (Aetna Better Health, UnitedHealthcare/UHC
      Community Plan, UHCCP, Molina, Amerigroup, CareSource, HealthKeepers,
      Healthy Blue) classify `medicaid` with the managed flag
      (`isMedicaidManagedBrand`). Like a commercial brand, a managed brand or
      a newly recognised commercial name with no name-matched contract pools
      across the facility's contracts of its own type; that pooling is
      deliberate.
    - Changing a classification moves the surgeon scorecard's payor-mix
      share (`computePayorMix`) and the payor-mix card as well as case
      pricing: these brands leave the commercial share for Medicaid, and
      MCR/MA spellings leave it for Medicare. Pin any new spelling in
      `classify-payor-class.test.ts`.
    - `payorNameMatches` needs a token-subset match; a lone token must be a
      known brand (`isPayorBrandToken`) or sit in a shared contiguous phrase.
- **Rebate units are per-`rebateType`, not a blanket scale.**
  `ContractTier.rebateValue` is a fraction only for `percent_of_spend`; every
  other type stores dollars. Route all Prisma→engine scaling through
  `scaleRebateValueForEngine` (`lib/rebates/calculate.ts`). A blanket ×100
  turned a `$30,000` fixed rebate into `$3,000,000`.
- **One tier resolver.** Tier selection is `resolveTier` / `resolveTierBy`, and
  a bracket's upper bound is `tierBracketUpperBound` (the next tier's
  `thresholdMin`, or `Infinity`) — all in
  `lib/rebates/engine/shared/determine-tier.ts`. A stored `spendMax` /
  `thresholdMax` never takes part in selection; using it leaves $0 gaps
  between tiers. Do not write another tier lookup.
- **Rebates are never auto-computed for display.** Earned/collected values come
  from explicit `Rebate` rows through the canonical reducers. The tier engine
  is for clearly-labeled *projection* surfaces only. The accrual timeline
  (`lib/contracts/accrual-timeline/`) follows this: `totals.earned` is
  `sumEarnedRebatesLifetime` over the contract's `Rebate` rows, and
  `totals.projected` is the open-period estimate, shown under its own
  "Projected" label: spend terms on accrual-basis, non-carved spend so far,
  plus each carve-out term's open window
  (`computeCarveOutOpenPeriodProjection`). The contract header's projection
  is a different, run-rate figure: `projectedRunRateRebate`
  (`lib/contracts/projected-rebate.ts`) applies the first tiered term's
  ladder (`computeRebateFromPrismaTiers`) to the header's Current Spend
  (Last 12 Months), labelled "projected at period end if current pace
  holds", and it shows on every contract, in force or not. It is the one
  surface that projects from trailing-12-month spend.
  `headlineProjection` (`lib/contracts/headline-projection.ts`) is still the
  open-period headline for the AI tools and the forecast. Every surface that
  projects the open period — the rebate optimizer, the Performance-tab forecast card,
  the tier card's tier progress (its `tierSpend` / `tierAchieved`, so a
  growth baseline is subtracted before the tier is picked) — reads the same
  timeline through
  `lib/contracts/open-period-projection.ts`
  (`loadContractOpenPeriodProjection`, per-term `openPeriods` with
  qualifying spend, paid share, tier and payable amount;
  `loadTermOpenWindowSpend` for tiered terms without a spend ladder). Payout
  math at a given spend is `payableRebateAtSpend` / `openPeriodTierStep`
  (`lib/contracts/open-period-payable.ts`); the optimizer client's what-if
  math (calculator, scenarios, utilization) calls the same helper through
  `lib/rebate-optimizer/what-if.ts` with the paid share and tier ladder the
  server puts on each opportunity. Zero qualifying spend is a paid share of 1
  (`paidShare`), so a window that just opened still shows its next-tier
  step; a term with no open period produces no projection row. The
  optimizer's actions share one per-request loader,
  `loadFacilityOptimizerProjections` (`lib/rebate-optimizer/facility-opportunities.ts`,
  React `cache()` keyed by facility and `asOf`, four contracts at a time).
  A contract whose projection throws is logged and returned as a
  `PROJECTION_FAILED` drop, which the optimizer shows as a "Could not
  project N contract(s)" notice; the rest still render. The alert synthesis
  likewise keeps alerting and leaves that contract's open tier alerts alone
  until the alert's recorded `period_end` has passed, then resolves them
  (`mapInBatchesSettled`, `lib/utils/map-in-batches.ts`).
  The tier-threshold alert and the vendor and facility Reports Calculations
  tabs use `openPeriodTierProgress` (`lib/contracts/open-period-tier-progress.ts`),
  so their gap equals the optimizer's; both tabs render it through
  `TierProgressProjectionCard` (`components/shared/reports/`). "Reached in X months" and the
  optimizer's missed-tier alert go through `tierReach`
  (`lib/contracts/tier-reach.ts`). Its window is `tierReachWindow`: the open
  period clamped to the later of the contract's effective date and the
  term's `effectiveStart`, and to the earliest of the period end, the
  contract's expiration and the term's `effectiveEnd` — never the
  contract's expiration alone. Reach is projected per day: spend so far ÷
  days elapsed × days remaining against the gap (a monthly rate is that
  daily rate × 30, with no one-month floor). Days elapsed and remaining run
  from the end of the newest feed day, capped at today (`tierReachClock`),
  so a feed that lags a few days is paced over the days it covers. They
  never run from the contract's latest matched purchase, so a dormant
  contract or one whose vendor stopped buying mid-window is still judged. Reach is not judged — no
  missed-tier alert, and the Calculations tabs say "too early to project" —
  until elapsed ≥ max(7 days, min(30 days, 25% of the window)), capped at
  the window length (`minElapsedDaysToJudgeReach`); a period's first days
  are too noisy to call a tier out of reach. It is not judged either when
  the facilities' COG feed is stale: the newest COG row of any vendor across
  the contract's participating facilities is more than 14 days old, or there
  is none (`STALE_SPEND_DATA_DAYS`, reason `data_stale`): the tabs say
  "Waiting for recent purchase data". Load that feed date with
  `loadFacilityFeedDates` / `latestFeedDateFor`
  (`lib/contracts/facility-feed-freshness.ts`) once per request for the
  facility set and reuse it across contracts and terms; never query it per
  contract. Vendor-portal surfaces never load a feed date: they pace on the
  wall clock (feed date = asOf), never show `data_stale`, and return
  `latestFeedDate: null`, so nothing about the facility's feed or another
  division's purchases reaches a vendor. Missed-tier alerts are computed live by the optimizer and are
  not persisted, so the alerts cron has nothing to auto-resolve for them.
  The missed-tier alert also still needs the window to end within 90 days.
  Open-period surfaces never project from trailing-12-month spend (the
  header's run-rate line above is the exception). The Overview tab's rebate-utilization card
  (`getContractPerformance`, `lib/contracts/contract-utilization.ts`) reads
  the same open-period state as the tier card for every evaluation period:
  a monthly, quarterly, semi-annual or annual term compares the open
  period's matched `tierSpend` with the per-period thresholds, and a
  lifetime term compares lifetime matched spend to date with the lifetime
  thresholds. The card is labeled "period to date", names its basis, and is
  hidden (with the tier card's projections) on a contract that is not in
  force (`isContractInForce`). Its dollars are payable, not gross: "rebate at
  current spend" is the term's open-period `projected`, and the top-tier
  ceiling carries the same paid share (`payableOpenPeriodUtilization`), so a
  ladder whose matched spend is all carved out shows $0 and a note
  (`utilizationPaidShareNote`) instead of the carve-out term's projection.
  A next tier that adds no payable rebate is not an opportunity, and no
  surface pitches a $0 step. The tier-progress list, the Reports
  Calculations card (`stepKind` / `noPayableStepReason` on
  `openPeriodTierProgress`; "No additional rebate projected") and the
  tier-threshold alert label or skip it through `opportunityStepKind`
  (`lib/rebate-optimizer/what-if.ts`); the alert synthesis passes
  `nextStepPayable` and raises nothing for such a step, so an open alert
  for it drops out of the keep set and auto-resolves on the next run.
  Every surface looks past a flat next tier with one rule,
  `pickPayableTierTarget` (`lib/contracts/open-period-payable.ts`): the
  target is the first later tier that adds payable rebate, so a
  fixed-dollar ladder whose next tier pays the same but a later one pays
  more stays an opportunity. `openPeriodTierStep` applies it, so the
  optimizer's tier list and ranked list, the Calculations card and the
  tier-threshold alert (`targetTierNumber`) name the same tier, gap and
  additional rebate as the optimizer engine (`laterTierGaps`), which
  drops a contract as `NO_ADDITIONAL_REBATE` only when no later tier pays
  more; the other surfaces then point at the immediate next tier with
  "no additional rebate projected". When a skipped tier pays less than
  today (a rate dip under a cumulative ladder), the step carries `dip`
  and the tier list and the card print `tierDipNote`: spend that lands
  in that tier's own band (its threshold up to the next tier's,
  `dip.bandEnd`) earns less. When more tiers are skipped after it without
  dipping, the note names that band alone and then the first tier that
  pays more. Do not pick
  a next tier by hand (`rebate-optimizer-open-period.test.ts` compares
  the surfaces). Renewal risk does not read that
  period-to-date figure: its utilization input is lifetime earned rebates
  (`sumEarnedRebatesLifetime`) over annual value × the top tier's rate of
  the first spend-dollar ladder (`lifetimeRebateUtilizationPct`), capped at
  100, and 50 when that ceiling is unknown or the top tier is not
  `percent_of_spend`.
  Renewal risk has one reducer and one loader,
  `calculateRenewalRisk` / `loadContractRenewalRisk`
  (`lib/contracts/renewal-risk.ts`), used by the contract detail page, the
  facility analytics action and the vendor renewal batch, so a contract
  scores the same everywhere (`renewal-risk-surface-parity.test.ts`). Its
  other inputs: days to expiration, the stored compliance rate (50 when
  null), the mean absolute variance of the latest 50 invoice lines from
  the contract's vendors at its participating facilities, and the count of
  unread facility-portal alerts on the contract at those facilities.
  On the vendor surfaces (the renewal batch and the vendor side of
  `getRenewalRisk`) the invoice input is restricted to the caller vendor's
  own invoices and its visible divisions (`invoiceDivisionVisibleWhere`), so
  on a grouped contract the vendor score may differ from the facility
  score, which reads every vendor on the contract. The vendor batch takes at
  most 200 contract ids (`vendorRenewalRiskBatchInputSchema`). Compliance
  and utilization are clamped to 0..100. The score is the fixed six-factor
  weighted sum (days 0.2, compliance 0.25, variance 0.2, responsiveness
  0.15, utilization 0.1, issues 0.1), with no renormalization.
  Responsiveness has no data source and uses a fixed 8-hour response time
  (33.3 × 0.15 = 5 points). Levels: medium from 30, high from 60
  (`RENEWAL_RISK_MEDIUM_AT`, `RENEWAL_RISK_HIGH_AT`).
- **Outstanding is earned minus collected.** Every outstanding / uncollected
  number goes through `lib/contracts/rebate-outstanding.ts`
  (`sumOutstandingRebates`, `rebateOutstanding`; for ledger rows
  `sumLedgerOutstanding` / `ledgerRowOutstanding` in
  `lib/contracts/transactions-display.ts`). Negative `[auto-true-up]` rows
  net against it; never sum `max(0, earned − collected)` per row. A row whose
  pay period has not ended counts toward neither earned nor collected, so a
  collection logged against the open period never shows as a credit and the
  rows sum to the total. Display a possibly-negative outstanding through
  `presentOutstanding` (`OutstandingAmount` in components); `rebate_due`
  alerts gate on the canonical outstanding, not on an uncollected row. An
  uncollected negative row shows its own negative outstanding with status
  "Adjustment" (`ledgerCollectionStatus`), never Pending or Overdue. `rows` interleaves period subtotal rows
  (`isPeriodSubtotal`) with the month rows, so read `totals` — never sum
  `rows`.
- **A collection rate is collected ÷ earned on the same rebate rows.** The
  dashboard's rebates card shows lifetime figures: earned is
  `sumEarnedRebatesLifetime`, and `rebateCollectionRateLifetime` divides the
  collections against those same ended rows
  (`totalRebatesCollectedOnEarnedLifetime`) by it, so the rate never exceeds
  100%. `rebateCollectionRateYTD` (digest emails, AI tools) divides
  `sumCollectedOnRebatesEarnedInWindow` (`lib/contracts/rebate-collected-filter.ts`:
  collections against rows whose pay period ended in the window) by
  `sumEarnedRebatesInWindow`; both use `isRebateEarnedInWindow`. The
  dashboard's rebate yield is rebates earned YTD over on-contract spend YTD
  (`facilityRebateYield`, `lib/dashboard/rebate-yield.ts`), both on the
  Jan 1 – today window. Cash received
  in the window (`sumCollectedRebatesInWindow`, `totalRebatesCollectedYTD`) is
  a separate figure — a prior-year rebate paid this year belongs to it and
  never to the rate. Components display the server rate; they do not divide
  collected by earned themselves.
  - **Reports use the same basis.** The Reports header, per-type tabs and PDF
    totals are rebates earned in the range (`isRebateEarnedInWindow` from the
    range start to `reportAsOf`): earned is `sumEarnedRebatesInWindow`,
    collected is `sumCollectedOnRebatesEarnedInWindow`, labelled as collected
    on those earned rebates ("Collected on Earned"), not cash received, and
    outstanding is `sumOutstandingRebates` over the same rows, so earned −
    collected = outstanding (`buildReportDataRows`,
    `lib/reports/report-data-core.ts`). Period rows bucket both by
    `payPeriodEnd` (`withBucketedRebates(…, "earned_period")`). Per-contract
    report spend (per-type tabs and PDF, `computeSyntheticContractPeriods`)
    is matched, contract-wide spend (`accrualSpendWhere` + `cogFacilityWhere`)
    on a grid of every calendar month in the range. The Overview tab's spend
    is different: every COG row at the session facility, matched or not. The
    Overview vendor filter selects the facility's contracts where that vendor
    is primary (`reportVendorFilterScope`, `lib/reports/vendor-filter-scope.ts`)
    and scopes contracts and rebates to those contracts, and COG to that
    vendor's rows plus rows on those contracts (`cogWhere`).
    - **Report rebate scope is per surface.** The per-type tabs read
      contracts the facility owns (`reportContractWhere(facilityId, type)`,
      `lib/reports/report-contract-scope.ts`, engine-eligible status). The
      Overview counts and values every contract the facility owns or
      participates in (`contractsOwnedByFacility`, any status) and totals the
      session facility's rebate rows (`rebate.facilityId`) on engine-eligible
      contracts in the range, clamped with `reportEarnedWindow`. The By
      Rebate Type tab (`getRebateBreakdownByType`) is lifetime and ignores
      the range: every rebate of `reportRebateContractWhere(facilityId)`
      (owned or participant, engine-eligible); earned, collected
      (`sumCollectedRebates`) and entries count the same rows, open periods
      included (`earnedBasis: "every_row"`), so collected never exceeds
      earned for a type. Their totals differ by
      design. On every surface a draft or pending contract's rebates count
      nowhere (`report-rebate-scope-per-surface.integration.test.ts`).
      Reports open on the last 3 months (`REPORTS_DEFAULT_RANGE_MONTHS`);
      the rebate PDF defaults to the current quarter.
- **Engine accrual rows are locked.** A `Rebate` row whose `notes` starts with
  one of `AUTO_ACCRUAL_PREFIXES` belongs to the accrual engine: test with
  `isEngineAccrualNotes`, refuse delete and earned-amount edits, and keep the
  prefix on a notes edit with `preserveEngineAccrualPrefix`
  (`lib/contracts/recompute/auto-accrual-prefixes.ts`). Details in
  `lib/contracts/recompute/AGENTS.md`.
- **Accrual spend is the vendor's spend in scope, contract-wide.** A COG row
  counts toward a contract's rebates and tiers when its vendor is in the
  contract's vendor set (`contractVendorIds`: primary plus
  `additionalVendorIds`) and it is unmatched or matched to that contract, at
  any match status, inside the term's category scope
  (`accrualSpendWhere({ id, vendorIds })`,
  `lib/contracts/accrual-spend-filter.ts`, plus
  `buildUnionCategoryWhereClause` / `buildCategoryWhereClause` over the
  facility's COG category universe). A row matched to another contract never
  counts, so one division's purchases never enter another division's
  contract. An unmatched row still counts on every contract of the same
  vendor whose scope covers it. A contract shared across facilities reads
  every participating facility (`contractAccrualFacilityIds` +
  `cogFacilityWhere`, `lib/contracts/contract-facility-scope.ts`), never the
  session facility alone. This is the engine's basis and the basis of every
  facility surface that shows or projects what the engine pays (timeline,
  tier card, utilization, optimizer, alerts, forecast, facility audit,
  the Compare earned rate).
  - **Two bases.** `contractTaggedSpendWhere(contractId)` (contract id set,
    status `on_contract` / `price_variance`) is the other basis: vendor
    surfaces, bundle compliance, tie-in member compliance, synthetic report
    periods and `contract-matched-spend.ts`. The timeline, the open-period
    projection and `loadTermOpenWindowSpend` take `spendBasis` as a required
    argument with no default: facility callers pass `"accrual"`, vendor and
    null-facility callers `"contract"`, and a function both portals reach
    passes `spendBasisForCaller(callerFacilityId)`. `effectiveSpendBasis`
    forces `"contract"` whenever `callerFacilityId` is null, so no vendor
    path can read the accrual basis (`vendor-spend-basis-guard.test.ts`).
  - **Carved SKUs.** A carved row (a `carve_out` term and a pricing row with
    `carveOutPercent`) counts toward the spend tier but is left out of the
    spend payout. The carve-out writer pays only rows with an `on_contract`
    / `price_variance` status (`carveOutBasisWhere`), so an unmatched carved
    row earns nothing.
  - **Spend (Last 12 Months).** A contract's figure on the list, the header,
    the Compare tab, the facility capital card and the contracts CSV is one
    function, `loadContractsCurrentSpend`
    (`lib/contracts/contract-current-spend.ts`): `ContractPeriod` rollups,
    else contract-tagged matched spend, else the vendor's accrual-basis
    spend in the contract's categories (`source: "vendor"`,
    `loadContractsAccrualSpend`, `lib/contracts/contract-accrual-spend.ts`).
    The vendor tier is facility-only (`callerFacilityId: string`). The
  header's `period` option (`getContract(id, { periodId })`) swaps the
  trailing 12-month window for that period's dates, so the list equals the
  header only without it (`contracts-list-header-spend-parity.integration.test.ts`
  compares them with no period). The
  Compare tab's "Earned rate (12 mo)" is `loadContractsTrailingEarnedRate`
  (same file, `earnedRebateRate` over `loadContractsRebateBasisDailySpend`):
  earned ÷ the spend the rebates were paid on, inside the earned pay
  periods. That is accrual-basis spend, except for a contract whose only
  terms are carve-outs (`isCarveOutOnlyContract`), which divides by its
  carve-out basis (`carveOutBasisWhere`: matched-status rows only). The dashboard
  rebate yield is not on this basis: it is rebates earned YTD ÷ YTD
  on-contract spend (`facilityRebateYield`, `lib/dashboard/rebate-yield.ts`). The vendor
  portal stays on contract-tagged spend: performance spend and rebate rate
  through `loadContractsMatchedSpend` / `earnedRebateRate`
  (`lib/contracts/contract-matched-spend.ts`); the contract header's
  effective rate is lifetime earned ÷ contract-tagged lifetime spend, with
  no `ContractPeriod` read. A vendor rate above the contract's top percent
  tier rate, or above 100%, is never shown (`vendorEffectiveRate`,
  `lib/vendor/contract-header-labels.ts`). `topTierRatePct` skips a
  `carve_out` term's tiers and adds the contract's highest pricing
  `carveOutPercent` (`loadCarveOutMaxFractions`) to the ceiling; with no
  priced carve rate it falls back to the percent-tier ceiling, and to 100%
  only when there is no percent tier either. The header prints
  `EFFECTIVE_RATE_HIDDEN_NOTE` and the portfolio rate leaves that contract
  out. Market
  share through `loadVendorMarketShare` (`lib/vendor/market-share.ts`, on
  `computeCategoryMarketShare`), with the prior window and per-facility share
  in the same window. The one exception is the Reports performance summary's
  "Market Share" column (`getVendorPerformanceSummary`): it is the mean of the
  stored `Contract.currentMarketShare` over the facility's primary-owned
  contracts (`averageStoredMarketShare`, `lib/vendor/performance-summary.ts`),
  the pre-Dec-1 basis restored on purpose, so it does not equal the
  market-share page.
- **Recompute failures are returned, not swallowed.** An action that writes
  COG rows (import, edit, delete, re-match, backfill, vendor mapping) or
  accrual-relevant contract fields re-matches, calls
  `recomputeAccrualsAfterCogChange` with every vendor it touched, and returns
  `recomputeFailures: accrualRecomputeWarnings(report)`
  (`lib/contracts/recompute/after-cog-change.ts`). The client calls
  `warnRecomputeFailures("<action label>", result)`
  (`hooks/recompute-failures-toast.ts`) on success, which shows a warning
  toast when the list is non-empty. A new caller must do both halves.
  `recomputeAccrualsAfterCogChange` recomputes every engine-eligible
  contract that covers a passed vendor at the facility. It has no
  contract-id narrowing: an unmatched row, or a row moving from unmatched to
  contract B, changes the spend of every sibling contract of that vendor. A
  vendor caller never gets the list — its steps name contracts across the
  facility and other divisions: log it and return only a flag, as
  `createPendingContract` does on auto-activation (`refreshIncomplete`).
- **COG savings have two formulas, one per match status.** An `on_contract`
  row's savings are list minus contract price times quantity
  (`onContractListSavings`, `lib/cog/savings.ts`), 0 when the pricing row has
  no list price; its `isOnContract` is true. A `price_variance` row's savings
  are contract minus paid (`computeCogSavings`) and its `isOnContract` is
  false (it is matched to a contract but not on it cleanly).
  `computeCogSavings` returns `uomMismatch: true` and no savings when contract price and unit
  cost differ by a near-integer multiple (each vs. box), and no savings when
  the result would exceed the line's spend. COG re-match writes (facility and
  vendor COG) go through `writeCogEnrichment` (`lib/cog/enrichment-write.ts`):
  pass it only the rows `enrichmentChanged` flags, and it writes them in bulk
  batches ordered by id — don't loop per-row updates.
  `COGRecord.savingsAmount` is signed: positive is an undercharge, negative an
  overcharge. Never net the two into one "savings" total; the
  price-discrepancy summary (`getPriceDiscrepancySummary`) reports them
  separately, and `getCOGStats` carries no savings figure.
  When it withholds savings on a priced row it says why in `suppressedReason`
  (`uom_mismatch` | `exceeds_spend`), stored as `savingsSuppressedReason` on
  `cog_record` and `vendor_cog_record`. The COG table shows it as "Price
  discrepancy" and `getCOGStats` counts it, both through
  `cogRowPriceDiscrepancyReason`; never show such a row as a bare "—".
  Such a row is held for review, not a price variance: it shows the short
  reason (`SAVINGS_SUPPRESSED_SHORT`) and no %, sorts after real variances,
  is "Needs Review" in the discrepancy table (never Overcharge or
  Undercharge), carries the reason in the CSV (`priceDiscrepancyCsv`), and is
  in no severity band (`getPriceVarianceSeverityBreakdown` adds `NOT:
  PRICE_DISCREPANCY_SUPPRESSED_WHERE`). `getPriceDiscrepancies` loads held
  rows in their own query and cap (1,500 priced rows, 500 held), and the
  summary reports both counts. `PRICE_DISCREPANCY_SUPPRESSED_WHERE`
  (`lib/cog/savings.ts`) is the SQL twin of `cogRowPriceDiscrepancyReason`
  and must select exactly the rows it names: savings null, and a known
  reason or `uomMismatch`. An unknown stored reason is priced on both sides,
  and the filter never evaluates to NULL, so `NOT` of it keeps every priced
  row (`price-discrepancy-suppressed-where.test.ts` checks it under SQL
  three-valued logic; the `.integration` twin checks real rows).
- **Purchase compliance reads the matching engine.** The compliance report
  classifies each COG row from its stored `matchStatus` with
  `complianceFromMatchStatus` (`lib/contracts/compliance.ts`): `on_contract`
  is compliant; `price_variance` is a violation only for an overcharge above
  `PRICE_VARIANCE_TOLERANCE` (5%), never for a discount; a `price_variance`
  row with `uomMismatch` is `uom_review` ("needs review"), not compliant and not a
  price violation. Compliance does not inherit the matcher's fallbacks or its
  category and facility gates: `pending` and `out_of_scope` rows, and
  `on_contract` / `price_variance` rows whose SKU is not priced on any of the
  vendor's contracts (pricing-file or vendor+date matches, `skuOnContract`),
  are judged by `evaluatePurchaseCompliance` against the facility's
  contracts in the matcher's set (`cogMatchContractWhere`), each by its own
  term, so a purchase made in term on a contract that has since expired stays
  compliant.
- **A tie-in bundle has one evaluator.** The bundle page and the contract's
  tie-in card both call `computeBundleStatus` (`lib/contracts/bundle-compute.ts`)
  and render `evaluateBundle` (`lib/contracts/bundle-evaluate.ts`). Member
  spend is matched and contract-wide inside the bundle window
  (`bundleMemberSpendWhere`). A member meets its minimum within half a cent
  (`meetsBundleMinimum`, `BUNDLE_SPEND_EPSILON`,
  `lib/contracts/tie-in-compliance.ts`), in every payout mode and in the
  display; a proportional member with no minimum is not met.
- **Cash rebates and capital paydown are separate figures.** Rebates on
  `tie_in` and `capital` contracts, and on a contract linked to a capital
  contract through `tieInCapitalContractId`, pay down the equipment balance
  (`isCapitalAppliedContract`, the same set the capital schedule reads). A surface
  that totals rebates across contracts splits them with
  `splitRebatesByCapital` / `splitEarnedRebatesLifetime` and friends
  (`lib/contracts/rebate-capital-filter.ts`), which wrap the canonical earned
  and collected reducers and return `{ cash, capitalPaydown, total }`; render
  it with `RebateCapitalBreakdown` and keep the combined total visible. The
  rebate query selects `contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT }` and passes the rows through `loadTieInCapitalTargets`. The
  contract header's "applied to capital · cash rebate" line uses the same rule:
  the capital schedule returns `rebateCapitalSplit` (`splitCollectedRebates`) and
  `TieInRebateSplit` prints it.
  - **Overflow to cash.** A capital group is a `tie_in` / `capital`
    contract plus the contracts linked to it. Its capacity is the financed
    principal (`sumFinancedPrincipal`; `totalValue` for a capital contract
    with no items) minus payments and credits; a group with no capital line
    items and no such principal is all capital. Collected rebates (ordered
    by `collectionDate`) and earned rebates (by `payPeriodEnd`) fill the
    capacity first; every dollar past it is cash, and the row that crosses
    it is split pro rata (`capitalSharesForGroup`). The loader
    (`loadTieInCapitalTargets` → `loadCapitalShares`) reads each group's
    whole ledger, so a windowed list still splits in lifetime order. It
    takes a required `ledgerScope`: facility surfaces pass `null`, every
    vendor surface passes `contractsPrimaryOwnedByVendor(vendorId,
    divisionIds)`, so a vendor's split reads only rebates on contracts it can
    see and its boundary is computed from those rows alone (a visible
    capital-applied row whose capital contract it cannot see is all
    capital). The vendor surfaces print `VENDOR_CAPITAL_SPLIT_NOTE`
    (`lib/vendor/contract-header-labels.ts`) to say the facility's split can
    differ (`capital-ledger-division-scope.test.ts`). Every capital
    balance read — the schedule, the capital projection and the vendor
    report balance — takes its rebate paydown from the same allocation
    (`splitWithCapitalShares` / `loadCollectedCapitalPaydown`), never from
    the uncapped `sumRebateAppliedToCapital`. Rows
    need `id` in their select, and a capital-applied row without its
    `capitalShare` throws (`CAPITAL_ALLOCATION_NOT_LOADED`). The capital
    schedule's remaining balance is principal minus capital payments, so
    cash dollars never push it below zero. Pinned by
    `rebate-capital-split-parity.test.ts` and
    `capital-overflow-parity.test.ts`.
- **A tie-in links only to a capital contract its facility owns.**
  `lib/contracts/tie-in-capital-link.ts` owns the rule on both sides. Writes
  (`createContract`, `updateContract`, submission approval) call
  `assertTieInCapitalLinkForFacility`: the target must have
  `facilityId` equal to the caller's facility (shared is not enough), the
  same vendor, and type `capital`, and the linking contract must be owned by
  the caller's facility. Vendor submissions resolve the reference with
  `resolveVendorTieInCapitalReference` (id, or contract number trimmed and
  case-insensitive, among capital contracts the vendor is primary on, can
  see by division, and the submission's facility owns). Every capital
  schedule read takes siblings through `tieInSiblingContractWhere` (same
  link, and `facilityId` and `vendorId` equal to the capital contract's);
  vendor reads add `contractsPrimaryOwnedByVendor`. The cash / capital split
  applies the same rule: `isCapitalAppliedContract` counts a linked contract
  only when its loaded target (`loadTieInCapitalTargets` on the surface,
  `attachTieInCapitalTargets` when the target is in hand) has the same
  vendor and facility, and throws when a linked row's target was never
  loaded. So a link stranded by an older vendor change is cash on both. A
  link failure is a `TieInLinkError`;
  approval returns it as `{ ok: false, code: "tie_in_link" }`. An update
  re-checks the link only when the link or the vendor actually changes; a
  vendor change that strands the stored link clears it and returns
  `tieInCapitalLinkCleared` instead of refusing the save.
  - **Row locks.** A new link writer calls
    `recheckTieInCapitalLinkInTransaction` (a `FOR SHARE` lock on the
    target, then the full check on `tx`) as the first statement in its
    transaction. `updateContract` first locks its own row `FOR UPDATE` and
    the target `FOR SHARE` through `lockContractRows`, which always locks
    in id order (so two contracts linking to each other cannot deadlock),
    and re-reads its own vendor and owner inside the transaction. Approval
    is the one exception: it re-checks as the last statement before commit,
    because a row lock lasts until commit and approval's transaction is long
    (up to 120s), which would make a concurrent delete wait past its 30s
    statement timeout.
  - **Unlinking.** Deleting a contract, or changing a capital contract's
    vendor or moving its type away from `capital`
    (`capitalChangeStrandsTieInLinks`), clears every link to it in the same
    transaction through `unlinkIncomingTieInLinks`. That function locks the
    capital contract and the currently linked contracts `FOR UPDATE` in id
    order, then clears by the link column alone, across facilities, so links
    from before the facility rule are removed too. A concurrent link either
    lands first and is cleared, or waits and is refused. The caller audits
    the cleared ids and invalidates those contracts' analytics, and the
    update returns `tieInLinksUnlinked` for a warning toast
    (`tieInLinksUnlinkedNotice`).
  - The update audit records every link change as `{ from, to }`. The vendor
    clears a submission's reference with `tieInContractId: null` or `""`.
    Guarded by `scanTieInLinkWrites` in
    `server-action-auth-scope-scanner.test.ts`.
- **A carve-out needs a carve-out term.** Pricing rows may carry a
  `carveOutPercent`, but nothing is carved until the contract has a
  `carve_out` term: every reader goes through `carveOutSpendExclusionFrom` /
  `isCarvedOutSpendRow` (`lib/contracts/accrual-spend-filter.ts`), the
  forecast included (`forecastCarveOutRate`). A price-file import creates
  the term itself: when at least one pricing row has `carveOutPercent > 0`
  and the contract has no `carve_out` term, `ensureCarveOutTermFromPricing`
  adds "Carve-Out (from pricing file)" over the contract's dates, and the
  Pricing tab says so. Re-importing a price file with carve-out rates
  therefore brings back a carve-out term that was deleted by hand: clear the
  rates in the file, or delete the term again after the import.
- **Per-period capital amounts are stored.** A capital item with payment type
  "variable" saves its amounts through `saveCustomCapitalSchedule`
  (`lib/actions/contracts/capital-line-items.ts`), which sets
  `Contract.amortizationShape = "custom"` and rewrites
  `contract_amortization_schedule` in one transaction. It refuses a contract
  with more than one capital item and amounts that do not pay off the
  financed amount (`customScheduleBalanceProblem`, within the larger of $1 and
  0.05%). `getContractCapitalSchedule` and its vendor twin read the stored
  rows, dated by the capital item's cadence (`customScheduleCadence`), and the
  shortfall ledger follows from that schedule. The same balance check runs at
  entry through `capitalItemsScheduleProblem` (drafts:
  `capitalDraftsScheduleProblem`; a submission's JSON:
  `pendingCapitalScheduleProblem`): the capital editor shows it inline, the
  new-contract form refuses to create the contract, and `createPendingContract`
  and the vendor submission form refuse the submission. The forms check only
  a capital or tie-in contract and send no capital items for another type.
  `updatePendingContract` checks new `capitalLineItems`, and the stored ones
  only when the save turns a symmetrical schedule into per-period amounts; a
  notes or terms save is never blocked by a stored schedule the edit form
  cannot change. When the amounts total more than the financed amount and no
  interest rate is set, the message says so and asks for the rate.
- **A submission's capital values live on its capital items.** When
  `PendingContract.capitalLineItems` has items, they are the only source:
  approval builds the contract from them (`buildCapitalLineItemsFromPending`,
  `lib/contracts/pending-extract.ts`), the facility review dialog renders the
  same builder's output (`pendingApprovalCapital` → `PendingCapitalDetails`),
  and the vendor edit form edits the items themselves, one set of fields per
  item (`capitalItemDraftsFromStored` / `applyCapitalItemDrafts`,
  `lib/contracts/pending-capital-items.ts`). The top-level `capitalCost`,
  `downPayment`, `interestRate`, `termMonths` and `paymentCadence` columns are
  a copy: `createPendingContract` and `updatePendingContract` write them from
  `capitalColumnsFromItems` (sums, and a rate, term or cadence only when
  every item shares it, else null), and both refuse a top-level value that
  disagrees with the items (`capitalColumnConflicts`). Never display or edit
  those columns for a submission that has items; they are the source only
  when it has none. The submission form hides its Phase-2 capital inputs once
  a capital item exists and sends no top-level capital values with items. The
  edit form sends `capitalLineItems` only when an item changed, which re-runs
  the per-period balance check for that save. A save whose contract type is
  not capital or tie-in clears the items and the capital columns, so the
  dialog and approval both show none. Capital items or values sent for such
  a type are refused by `createPendingContract` and `updatePendingContract`
  (`sendsCapitalValues`), including an update that omits the type while the
  stored type is not capital or tie-in. A line is `variable` only when approval
  stores per-period amounts.
- **A review decision names the version it was made on.**
  `updatePendingContract` edits only a draft, rejected or revision-requested
  submission, so a submitted one cannot be edited in place. It can still be
  sent back, edited and resubmitted while a reviewer's dialog stays open on
  the old values. `approvePendingContract`, `rejectPendingContract` and
  `requestRevision` therefore take the `submittedAt` the dialog was opened
  with (a resubmit sets a new one) and refuse a mismatch, a missing value or
  a submission that is no longer `submitted` with "This submission changed
  since you opened it. Reload to review the latest version." The status
  write repeats the check in its `where`, so a change between the read and
  the write is refused too. The refusal is returned (`PendingReviewResult`,
  `lib/contracts/pending-review-result.ts`: `{ ok: false, error, code:
  "stale_review" }`, or `code: "tie_in_link"` when approval refuses the
  submission's capital contract link); the hooks in
  `hooks/use-pending-contracts.ts` show `error` and invalidate the pending
  list. Other failures still throw.
- **Vendor COG is re-matched per division.** Every vendor COG re-match goes
  through `recomputeVendorCogPerDivision(vendorId, divisionIds)`
  (`lib/cog/vendor-cog-recompute.ts`): each division's rows are matched
  against the contracts that division can see, so a division's rows never
  land on another division's contract. With `UNRESTRICTED_VENDOR_DIVISIONS`
  (`lib/contracts/vendor-cog-scope.ts`, never a literal `undefined`) it covers
  every division and then the undivisioned rows against all of the vendor's
  contracts; with a list it covers only those divisions. Callers: the vendor's
  own re-match and COG import, contract create, update and delete, mass upload
  (`ingestExtractedContracts`) and vendor-submission approval
  (`materializePending`) — all through `rematchVendorCogForVendors`, after the
  write commits, with its failures returned as `recomputeFailures` (to a
  vendor caller only as a flag; see "Recompute failures") — and
  Admin → Vendors → "Re-match vendor COG" (`adminRematchVendorCog`).
  Mass upload runs the same post-commit flow as `createContract`, once per
  batch: facility COG re-match per distinct vendor
  (`recomputeMatchStatusesForVendor`), the vendor COG re-match, then one
  `recomputeAccrualsAfterCogChange` for the facility. A failure in any step is
  returned in `recomputeFailures`; the contracts stay created.
- **Term writes and the recompute button are audited.** `lib/actions/contract-terms.ts`
  writes `contract_term.created` / `.updated` / `.deleted` / `.tiers_updated`
  with before and after snapshots (`lib/contracts/term-audit.ts`). The
  Recompute Earned Rebates button passes `{ trigger: "recompute_button" }` to
  `recomputeAccrualForContract`, which writes `contract.accruals_recomputed`;
  recomputes that follow a term or contract edit are covered by that edit's
  own audit row. An audit failure never fails the write.
- **A term update changes only the fields it was given.** `updateTermSchema`
  carries defaults, so `updateContractTerm` keeps only the keys present in
  the input; never spread the parsed object. The update also refuses a
  category scope with no category and `marginal` on an unsupported type when
  the update touches those fields.
- **Volume baselines go through one helper.** A volume term with
  `growthOnly` and a `volumeBaseline` pays only on units above the baseline:
  `volumeGrowthBaseline(term, coverage)` (`lib/contracts/recompute/volume-shared.ts`)
  feeds `computeVolumeTierRebate` (COG, PO and timeline paths) and the CPT
  writer's engine config (`NEGOTIATED_FIXED`), prorated on a stub window like
  the thresholds. `rebateMethod` is chosen in the term form for the types in
  `MARGINAL_METHOD_TERM_TYPES` (`lib/contracts/rebate-method-support.ts`);
  the term validators reject `marginal` on any other type.
- **Contract pricing imports are audited and say their mode.**
  `importContractPricing` writes `pricing.contract_pricing_imported` with the
  mode, the row counts before and after, and whether a carve-out term was
  created. `/api/import-contract-pricing` takes
  `mode: "replace" | "merge"` (merge upserts by `normalizeSku` of the vendor
  item number and keeps the rest); the Pricing tab shows which mode is active.
- **Editing a contract never re-derives a stored total or metric.** The edit
  form fills `totalValue` from COG only when the stored value is zero
  (`shouldDeriveTotalsOnEdit`). It previews `complianceRate` and
  `currentMarketShare` but the save omits them (`contractUpdatePayload`), and
  `updateContract` writes either only when it differs from the stored value.
- **Case margin % is measured on priced cases.** A case with no resolved
  reimbursement has unknown revenue, so its spend stays out of every margin
  percentage. `pricedCaseMargin` (`lib/case-costing/priced-margin.ts`) owns
  the ratio and returns `null` when nothing is priced; never write
  `(reimbursement − spend) / reimbursement` over a case list, and never turn
  the `null` into 0%. It is called inside `deriveSurgeons`,
  `computeFacilityAverages`, `aggregateSurgeonComparison`
  (`lib/case-costing/surgeon-comparison.ts`), the true-margin summary and the
  scorecard PDF's loader (`lib/pdf/surgeon-scorecard-data.ts`), so the
  surgeon scorecard, the case-costing hero, the Financial tab, the Compare
  page, the Reports true-margin card and the PDF agree. Every one of those
  prints its coverage (`pricedCoverageLabel`, "N of M cases priced") and "—"
  (`formatPricedMarginPct`; "N/A" in the PDF) when nothing is priced; a new
  margin surface must do both. A dollar margin shown beside the percent is on
  the same priced cases (`pricedMargin`, `pricedStandardMargin`); an all-case
  figure — average case cost, the true-margin all-case total — is labelled as
  all-case. A per-case margin (`calculateMargin`, the cases list) is a single
  case and needs no coverage. An average margin in dollars is per priced case
  (`avgMarginPerPricedCase`): the Reports page's "Avg Margin / Priced Case"
  card (`getCaseCostingReportData`), its Surgeon Comparison column and its
  monthly "Margin · priced cases" column, and the single-contract payor
  margin card and calculator, all print coverage beside it. Coverage also
  says how many of the priced cases are estimated, and the contracted-only
  margin % sits beside the priced one — see "Every reimbursement figure
  says how it was priced" above.
- **A SKU on several contracts resolves by one rule.** `resolveSkuContract`
  (`lib/contracts/resolve-sku-contract.ts`) takes the contracts in scope that
  were in force on the order or invoice date and price the item through a
  pricing row whose own dates cover that date (`loadContractPricesBySku`,
  `contractPriceInForceOn`, `lib/purchase-orders/line-contracts.ts`). It picks
  the explicit link — the PO line's contract, then the PO's — when that
  contract is a candidate, else the first candidate: first match wins, as
  invoice pricing did before Dec 1 (`source: "first_match"`). Candidates are
  ordered by `compareFirstMatch`: the pricing row's effective date, latest
  first and undated last, then the pricing row id. Never pick by closest
  price. PO lines (`pickLineContract` delegates to it), invoice lines, PO
  compliance and the PO rebate writers all go through it, so a PO line and
  its invoice line get the same contract and price
  (`po-invoice-contract-parity.test.ts`). Details:
  `lib/purchase-orders/AGENTS.md`, `lib/invoices/AGENTS.md`.
- **A void invoice counts nowhere.** `voidInvoice` sets `status: "void"`
  (`VOID_STATUS`, `lib/invoices/status.ts`); void invoices are left out of PO
  quantity, duplicate checks, the invoice summary, `payment_rebate` accruals,
  renewal risk and contract insights.
- **Category and SKU names are never compared with raw `===` or Prisma `in`** —
  both are case-sensitive and under-count. Canonicalize both sides
  (`canonicalizeCategoryName`, `normalizeSku`). Carve-out pricing lines are
  deduplicated by `normalizeSku` (`lib/contracts/carve-out-lines.ts`).
- **Category mappings are per facility.** `CategoryMapping.facilityId` is the
  owning facility; `null` is a global default that only admin actions
  (`lib/actions/admin/category-mappings.ts`, behind `requireAdmin`) may write.
  - Read through `lib/categories/resolve.ts` (`loadConfirmedCategoryMap`,
    `resolveCategoryName`, `categoryMappingScopeWhere`). Resolution applies
    the global rules first, then the facility's own rules on top, so a
    facility rule overrides a global one for the same source category.
  - Write a confirmed rule with `upsertConfirmedCategoryMapping(tx, {
    facilityId, from, to })` inside a transaction. It takes an advisory lock
    on the facility and source category, updates or creates the row, and
    removes the inverse rule. Facility actions pass `facility.id`, never
    `null`.
  - Facility imports (`lib/actions/imports/`, `cog-import.ts`,
    `pricing-files.ts`) never create `ProductCategory` rows and never update
    the shared `Vendor` row (its `division` included).
  - Guarded by `category-mapping-facility-scope-scanner.test.ts`: every
    `categoryMapping` query names a facility scope, and global writes sit
    behind `requireAdmin`.
- **Org billing shows only the org's own Stripe objects.** `getVendorBilling`
  takes the organization from the session vendor, never the client, and reads
  through `loadOrgBillingSnapshot` (`lib/billing/org-billing.ts`).
  `resolveOrgStripeCustomer` (`lib/billing/stripe-customer.ts`) reports
  whether the customer itself is tagged with the org. On a tagged customer,
  subscriptions tagged to another org are dropped with `belongsToOrg` (shared
  with the Stripe webhook). On a customer found only through a subscription
  tag, only subscriptions whose `metadata.organizationId` is the caller's org,
  their invoices and a card attached to them are shown — never the
  customer's default card. Monthly amounts use the admin MRR reducer
  (`subscriptionMonthly`). Pinned by `org-billing-shared-customer.test.ts`.
- **`.xlsx` parsing goes through `parseXlsxMatrixBounded`**
  (`lib/xlsx/parse-xlsx-bounded.ts`) — never raw `workbook.xlsx.load`. It caps
  decompression bombs and trims the phantom 1M-row tail real exports carry.
- **File-header alias lists** (SKU / description / price column names) are
  imported from `lib/utils/parse-pricing-file.ts`, never re-inlined.
- **All PDFs render server-side** via `lib/pdf.ts` → `/api/reports/pdf`. Never
  add a client-side jsPDF helper; `grep -rl jspdf app components` must stay
  empty.

### React and client data

- **TanStack Query keys come from the `lib/query-keys.ts` factory.** Never an
  inline literal; extend a factory key by spreading it
  (`[...queryKeys.x.y(id), "extra"]`). A query's read key and every
  invalidation that should refresh it must share a prefix. Guarded by
  `query-key-factory-scanner.test.ts` (scans `app/`, `components/`, `hooks/`).
- **Server prefetch shares `queryOptions` with the client.** Queries a page
  needs on mount are defined once as `queryOptions` factories in
  `hooks/*-queries.ts`. The server page calls
  `getQueryClient()` (`lib/query/get-query-client.ts`),
  `prefetchQuery(xQueries.y(...))`, and wraps the client component in
  `<HydrationBoundary state={dehydrate(queryClient)}>`; the client hook passes
  the same factory to `useQuery`. Don't duplicate the key or `queryFn` on
  either side.
- **The React Compiler is on** (`reactCompiler: true`). Don't write to refs or
  call impure functions during render, and don't set state in an effect to
  mirror props.
- **react-hook-form values read during render use `useWatch`,** never
  `form.watch()` / `watch("field")` inline — the compiler memoizes the inline
  call and the UI stops updating.
- **Derive, don't mirror.** Compute from props/state during render or in
  `useMemo`; reset state with a `key` prop, not an effect.
- **Editable/reorderable lists key by a stable id, never the array index**, or
  deleting a row reuses the wrong row's UI state. (`react/no-array-index-key`
  is on; only `app/**/loading.tsx` skeletons are exempt.)

### Lint

oxlint reads `.oxlintrc.json` (that exact name — other names are silently
ignored). `no-console` allows `console.error` / `warn` / `info` only. Fix
warnings in code; add a config exception only for a whole class of file.

## AI actions

Every `"use server"` action calling the Anthropic API must:

1. `console.error('[<action-name>]', err, { facilityId, contractId })` before
   re-throwing. In prod the user only sees a digest; the server log is the
   only debugging path.
2. Surface a message naming the action and the failure kind — never let the
   client see "An error occurred in the Server Components render."

Model handles live in `lib/ai/config.ts` (Opus / Sonnet / Haiku 5.5;
`claudeExtractionModel` for contract extraction). `temperature` is rejected on
5.5. How a schema reaches the API depends on the model and on the installed
`@ai-sdk/anthropic` (4.0.x), not only on the schema:

- **Forced tool use.** Opus 5.5 and Sonnet 5.5 reject `tool_choice` `any` /
  `tool`; Haiku 5.5 accepts it
  ([Forcing tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools)).
- **When the SDK goes native** (`output_config.format`): only for a schema
  with at most 10 optional properties and no open (`z.record`) or recursive
  object. On Opus / Sonnet 5.5 it does so even when the call asks for
  `structuredOutputMode: "jsonTool"`, as `generateStructured` does. On Haiku
  5.5 `jsonTool` is honored and the `json` tool is forced.
- **Otherwise the SDK sends a `json` tool**: forced on Haiku 5.5,
  `tool_choice: auto` on Opus / Sonnet 5.5, where the model may answer in
  prose instead of calling it.
- **Anthropic's 24-optional / 16-union limits** apply only to native output
  and `strict: true` tools, never to a non-strict `json` tool
  ([Schema complexity limits](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)).
  With the SDK's 10-optional rule the optional limit cannot be reached, so the
  limit that bites is 16 parameters using `anyOf` or a type array — every
  `.nullable()` and `z.union` counts.
- **`outputMode: "plain"`** (`generateStructured`) is for a schema that cannot
  go native — over 10 optionals or an open object — on Opus or Sonnet 5.5,
  where the tool cannot be forced. `extractedContractSchema` (33 optionals, a
  `z.record`) is one. The chunked path sends the same shape to Haiku 5.5
  through a forced `json` tool, which has no such limits: `chunkExtractSchema`
  (36 optionals) goes through `generateObject` in
  `contract-extract-chunked.ts` that way. Keep that path on Haiku; on Opus or
  Sonnet 5.5 it would need `outputMode: "plain"`.

Guarded by `lib/ai/__tests__/structured-output-native-limits.test.ts`: it
builds the request for every registered schema with the installed SDK and
fails when one that goes native breaks a native limit, and when one reaches
Opus or Sonnet 5.5 as an unforced `json` tool (move it to
`outputMode: "plain"`, as `extractedInvoiceSchema` was, or add it to
`UNFORCED_JSON_TOOL_ALLOWLIST` with a reason). `plainOnly` and `haikuOnly`
registry entries are checked against each call's own text. A new
`generateStructured` / `generateObject` / `Output.object` call site must be
added to its registry, and its schema must be an exported constant.

Chunked contract extraction (`lib/ai/contract-extract-chunked.ts`):

- Each chunk gets `CHUNK_MAX_OUTPUT_TOKENS`. A chunk that stops on the output
  limit is re-read as two halves in parallel, at most
  `MAX_TRUNCATION_SPLIT_DEPTH` levels deep (enough to reach one page from a
  ten-page chunk).
- The whole run has `CHUNK_EXTRACTION_BUDGET_MS` (240s, under the routes'
  `maxDuration = 300`, leaving room for upload, the Jev check and the
  response). When it runs out, in-flight calls are aborted and every section
  not yet read is counted as failed (`kind: "timeout"`); sections already read
  are kept.
- A section that cannot be read is counted, never dropped silently. Both
  extract routes pass the result to `reportPartialExtraction`, which logs it
  and returns the "Incomplete extraction" review warning
  (`lib/ai/partial-extraction-warning.ts`). The review dialog and the mass
  upload queue row (`QueuedDocument.partialWarning`) keep it on screen.
- A partial extraction is never cached, and the cache key
  (`contractExtractionCacheKey`, `lib/ai/extraction-cache-key.ts`) carries
  `EXTRACTION_CACHE_VERSION`. Bump the version whenever older entries must
  stop being served; never purge rows to do it.
- A client that goes away is detected with `isRequestAborted(err, signal)`
  (`lib/ai/abort.ts`), not `err.name === "AbortError"`: Next aborts
  `request.signal` with an error named `ResponseAborted`. The routes answer
  499 and an abort is never counted as an unread section.

Extracted terms go through `lib/ai/extracted-terms.ts` on every save path
(new contract, mass upload, vendor submission, pending approval) and in both
extract routes before caching:

- `sanitizeExtractedTerms` drops placeholder names ("No terms visible…",
  "N/A") and unknown-type terms without tiers; `createTermSchema` rejects a
  placeholder name server-side.
- `mapExtractedTermType` returns `null` for an unknown type. Never default one
  to `spend_rebate`.
- `extractedTermScope` keeps the extracted scope: a label becomes
  `specific_category`, resolved through `resolveCategoryName`, and a
  category-scoped term with no category blocks the save. A phrase such as
  "all Stryker products" is all products only when every word is filler or
  part of the vendor name passed in `vendorName`.
- A scope label is resolved with `resolveScopeLabel` (same file), never a
  hand-rolled loop: the whole label first, then the label with filler words
  and the vendor's name stripped from both ends (`stripScopeLabelFiller`, so
  "All Sports Medicine products" finds "Sports Medicine"), then its
  comma/and-separated parts. It stops at the first step that finds a category.
- `isEquipmentContributionTerm` / `buildEquipmentContributionSchedule` turn a
  `tie_in_equipment_contribution` term into the stored capital schedule, never
  rebate tiers. A term whose type maps to a real term type is never an
  equipment schedule, whatever its tiers or name say.
- `normalizeAIRebateValueChecked` reports a value it cannot store as a
  percentage; show `rejectedRebateValueMessage`, never zero it silently.

TypeSafe Jev (`TYPESAFE_API_KEY`) has three jobs: import column mapping
(`lib/ai/jev-column-mapping.ts`, local fuzzy fallback), the post-extraction
cross-check (`lib/ai/jev-contract-check.ts`, surfaced as review warnings), and
the chunk gate on the chunked extraction path (`lib/ai/jev-chunk-gate.ts`).
All three send the pinned `JEV_MODEL` (`lib/ai/jev-model.ts`), never
`jev-latest`. The cross-check pools its criteria budget
(`poolCriteriaBudgets`): a question with few candidates passes its unused
share to the ones that overflow, inside the 64k-token request and 32k-token
question limits. The per-question cap is sized at 2.5 characters per token so
digit-heavy text keeps headroom; do not size it at the limit.

The chunk gate:

  - **Off by default.** It runs only when `JEV_CHUNK_GATE=on` and a key is
    set, and only on the streamed upload route
    (`app/api/ai/extract-contract/stream`). Before turning it on for an
    environment, run `bun scripts/eval-chunk-jev.ts` on real long and scanned
    contracts and confirm gate recall stays at 100% at the threshold you use.
  - **What it asks.** One request per chunk (`CHUNK_GATE_MODEL`, which is
    `JEV_MODEL`), with three Nouls: commercial terms, contract facts, and
    covered products/scope. The questions live in
    `lib/ai/jev-chunk-gate-questions.ts`, which the eval imports.
  - **When a chunk is skipped.** Only a chunk after the first (any half of the
    first chunk counts as first) where every answer is below
    `JEV_CHUNK_GATE_THRESHOLD` (default 0.1). A gate failure or timeout, or the
    caller's `readAllPages=1`, reads the chunk.
  - **What the user sees.** Skipped pages come back as an info review line
    (`lib/ai/skipped-sections-warning.ts`) with a "Read all pages" action, and
    a result with skipped pages is never cached. The action asks for
    confirmation (review edits are lost) and sends `reuseS3Key`, so the route
    keeps the archived copy instead of writing a second one — only for a key
    this user's upload of the same file name minted
    (`isOwnContractUploadKey`) whose stored size and MD5 ETag match
    (`storedFileMatches`). If the re-run fails, the dialog goes back to the
    first extraction and shows the error.

For the cross-check and column mapping it selects from candidates that code
finds in the text; it never generates
values, so it is not a replacement for a Claude extraction. Measure any new
Jev use with `scripts/eval-column-mapping.ts` or
`scripts/eval-contract-extraction.ts` (`CHECK=1`) before switching a surface.

## Operations

- **Environments.** Railway `production` deploys from `main` (domain
  `tydei.com`), `dev` deploys from `dev`. Service config is code:
  `.railway/railway.ts`. Preview edits with `railway config plan` before
  `railway config apply`.
- **Migrations.** Schema changes ship as a Prisma migration
  (`bun run db:migrate`). Railway's pre-deploy step runs
  `scripts/prisma-deploy.sh` (`prisma migrate deploy`, with a one-time
  `0_init` baseline for a database that predates the migration ledger).
  `db:push` is for local iteration only.
- **Alerts and contract expiry** run from `GET /api/cron/synthesize-alerts`
  (bearer `CRON_SECRET`; the route 404s when the secret is unset). The caller
  is `.github/workflows/synthesize-alerts.yml` — an hourly GitHub schedule,
  which is best-effort and can lag, pointed at `vars.APP_URL` (default
  `https://tydei.com`). After changing alert or expiry logic, dispatch it by
  hand instead of waiting: `gh workflow run synthesize-alerts.yml`. Each run
  calls `expireContracts()`, synthesizes facility alerts, then vendor alerts
  per vendor (`runAlertSynthesisForVendor`,
  `lib/alerts/vendor-synthesize-persist.ts`: expiring contracts, tier
  threshold from in-force contracts the vendor is primary on, scoped by
  their contract; submission decisions carry the submission's
  `vendor_division_id`).
  Vendor alerts dedupe on `metadata.dedupeKey` (`vendor:<type>:…`; the tier
  key carries the period end): a dismissed key is never recreated, an open
  one is updated in place, and one no longer produced is resolved.
- **After an engine change.** Deploying new accrual logic does not change
  stored ledgers: `Rebate` rows are rewritten only when something triggers a
  recompute. Press **Recompute Earned Rebates** on the contract's
  Transactions tab, or run `scripts/recompute-facility-accruals.ts "<facility
  name>"` for a whole facility (what it skips is in
  `lib/contracts/recompute/AGENTS.md`). Then dispatch the alerts workflow so
  alerts reflect the new numbers.
- **Post-deploy backfills.** Stored links and findings move only when they
  are written again. After a PO linking change run
  `scripts/relink-po-line-contracts.ts` (`lib/purchase-orders/AGENTS.md`);
  after an invoice-validation change run `scripts/revalidate-invoices.ts`
  (`lib/invoices/AGENTS.md`) — once per facility, against that environment's
  database, after its migrations. List them under "Post-deploy steps" in the
  PR.
- **Production snapshot.** `bash scripts/refresh-prod-snapshot.sh` dumps the
  Railway `production` database (read-only `pg_dump`) into a local container
  `tydei-prod-snapshot` on port 5437 (`SNAPSHOT_PORT` to change). `--check`
  reports its age, `--force` refreshes; it is considered stale after 24h. Use
  it to measure whether a change moves real numbers before shipping.
- **Production data is test data.** There are no real users yet; the COG
  dates on prod were shifted forward on purpose so every time-windowed feature
  can be exercised. Clean up through app actions (audit logs and recomputes
  run) after taking a snapshot. This changes at launch.
- **Never point a test run or a script that writes at production.**
  `scripts/e2e-dev.sh` refuses the `production` environment.

## Launch hardening

Demo login buttons are gated by the **`SHOW_DEMO_LOGINS`** server env var (not
`NEXT_PUBLIC` — when off, credentials never reach the client). Before launch:
set `SHOW_DEMO_LOGINS=false` **and** delete the demo users from the database.

## Parallel agents

Several agents may work at once, each in its own worktree. They share the
machine, so each one keeps its own copy of everything stateful.

- **One port slot per agent.** Pick a free port and set all three together:
  `PORT=31NN BETTER_AUTH_URL=http://localhost:31NN NEXT_PUBLIC_SITE_URL=http://localhost:31NN`.
  A mismatched auth origin breaks sign-in.
- **A private database per agent.** Create a copy (for example
  `createdb -T tydei tydei_tmp_<agent>` on the local container while nothing
  is connected to `tydei`, a restored dump, or a testcontainer) and point
  `DATABASE_URL` at it. Never run against the shared local DB, and never run
  `bun run db:seed` or `db push` against it without the user's consent. A
  `tmp` name part lets the seed run without `ALLOW_SEED=1`; Railway hosts are
  always refused, and so is seed consent written in a `.env*` file. The full
  guard is in `tests/AGENTS.md` → Seeding.
- **Logs go to an agent-specific scratch folder** with unique names (agent id
  plus purpose), never a shared path such as `/tmp/dev.log`.
- **Don't copy `.env` into a worktree.** Export the variables in the shell
  instead; if a copy was needed, delete it before handing back.
- **An isolated Playwright MCP profile.** `.mcp.json` starts `@playwright/mcp`
  with `--isolated`, so each MCP client gets an in-memory browser profile and
  parallel agents don't fight over one persistent profile. Sessions do not keep
  cookies across a browser close; sign in again.
- **Migration timestamps are unique across open PRs**, not just on your
  branch. Before opening a PR with a migration, check the open PRs
  (`gh pr list`) and use a timestamp later than any of theirs.
  `lib/__tests__/migration-timestamp-scanner.test.ts` rejects duplicate or
  malformed names on every PR. On PRs into `dev`, CI also rejects a new
  migration that does not sort after the newest one on `dev`. Release PRs into
  `main` skip that check: never rename a migration that is already on `dev` to
  satisfy it, because the Railway dev database has applied it under its name.
- **PRs use `.github/pull_request_template.md`**: spec, risk tags, a risk
  manifest naming each vendor-facing field as identifying or financial,
  verification evidence, post-deploy steps and the invariants checklist.
