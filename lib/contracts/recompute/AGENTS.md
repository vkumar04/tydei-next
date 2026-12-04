# lib/contracts/recompute — rebate accrual engine

Root rules in `/AGENTS.md` apply. This directory turns contract terms plus
COG / PO / invoice / case data into `Rebate` rows. Those rows are the source
for every earned and collected number in the app.

## Shape

- `accrual-engine.ts` — `recomputeAccrualForContractWithFacility(contractId,
  facilityId)` is the one entry point. It owns the spend writer and dispatches
  each term to its term writer.
- Term writers — `volume-*.ts` (`volume.ts` is the facade to import),
  `po.ts`, `invoice.ts`, `carve-out.ts`, `threshold.ts` (compliance and
  market share). Each exports `compute<X>AccrualForTerm`, which returns an
  `AccrualWrite` and writes nothing, and `recompute<X>AccrualForTerm`, which
  persists that one write under the lock.
- `accrual-write.ts` — `AccrualWrite { wipe, rows, sumEarned }`,
  `noAccrualWrite`, `withContractAccrualLock`, `applyAccrualWrites`,
  `persistTermAccrualWrite`.
- `accrual-windows.ts` — `buildAccrualWindows` (the evaluation-window grid,
  including the final stub), `prorateThresholds`, `stubWindowNote`.
- `preserved-collected.ts` — the collected ledger and its reconcile:
  `loadPreservedCollectedPeriods`, `reconcileWithCollected`,
  `termAccrualWipe`.
- `auto-accrual-prefixes.ts` — the `notes` prefixes that mark engine rows.
- `after-cog-change.ts`, `after-invoice-change.ts` — which contracts to
  recompute after an import, edit or delete.
- `rebate-overlap.ts` — detects a manual earned entry that overlaps an engine
  accrual.
- `tie-in-shortfall-engine.ts` — tie-in shortfall ledger, run after accruals.

Shared with the read side, one level up in `lib/contracts/`:

- `accrual-spend-filter.ts` — which COG rows count, and the carve-out
  exclusion.
- `contract-facility-scope.ts` — which facilities' data a contract reads.
- `accrual.ts` — the spend-tier math per window (`buildEvaluationPeriodAccruals`,
  `buildWindowedMonthlyAccruals`, `payableTierRebate`).
- `refresh-contract-metrics.ts`, `refresh-metrics-for-vendor.ts` — the stored
  compliance / market-share / annual-value metrics that threshold terms read.

Callers of the entry point: the `recomputeAccrualForContract` server action
(`lib/actions/contracts/recompute-accrual.ts`), `recomputeAccrualsAfterCogChange`,
`recomputeAccrualsAfterInvoiceChange`, the COG import
(`lib/actions/cog-import.ts`), and `scripts/recompute-facility-accruals.ts`
(dry run unless `--apply`; `--help` lists what it skips). The script selects
every engine-eligible contract the named facility owns or joins through
`contractFacilities`, refreshes its stored metrics and then runs the engine.
It skips the shortfall ledger (it reads the session-gated capital schedule)
and cache invalidation (needs the Next.js runtime) — the per-contract
Recompute Earned Rebates button is the primary manual trigger and does both.

## Invariants

### Writing

- **Compute first, write once.** A recompute reads and computes every term's
  `AccrualWrite` outside any transaction, then persists all of them in a
  single transaction inside `withContractAccrualLock`, which takes
  `pg_advisory_xact_lock(hashtext(contractId))`. A term writer that throws
  aborts the whole recompute before anything is deleted. Never delete in one
  transaction and insert in another, and never write `Rebate` rows from a
  `compute…` function.
- **Ownership is by `notes` prefix.** Each writer stamps its rows with its own
  prefix from `auto-accrual-prefixes.ts`:

  | Prefix | Written by |
  |---|---|
  | `[auto-accrual]` | spend writer in `accrual-engine.ts` (every tiered term type not in `SPEND_WRITER_SKIP_TYPES`) |
  | `[auto-threshold-accrual]` | `threshold.ts` — `compliance_rebate`, `market_share` |
  | `[auto-volume-accrual]` | `volume-*.ts` — `volume_rebate`, `rebate_per_use`, `capitated_pricing_rebate` |
  | `[auto-carve-out-accrual]` | `carve-out.ts` — `carve_out` |
  | `[auto-po-accrual]` | `po.ts` — `po_rebate` |
  | `[auto-invoice-accrual]` | `invoice.ts` — `payment_rebate` |
  | `[auto-true-up]` | `reconcileWithCollected`, for any writer — the difference between a recomputed period and what was already collected for it |

  Term writers follow the prefix with ` term:<termId>`. The engine wipes every
  uncollected row carrying a prefix in `AUTO_ACCRUAL_PREFIXES` for the contract
  before inserting, so rows from a writer the terms no longer route to are
  removed. Import the constants; never inline a prefix string. Rows without a
  prefix are manual and must never match a wipe filter.
- **`Rebate.termId`** links an engine row to the `ContractTerm` that produced
  it (nullable, `onDelete: SetNull`). Every writer sets it. It is null on
  manual rows, on rows written before the column existed that the migration
  backfill could not attribute, and on contract-level rows the reconcile
  writes across several terms.
- **Engine rows are locked against manual edits.** UI and actions use
  `isEngineAccrualNotes` to refuse delete and earned-amount edits, and
  `preserveEngineAccrualPrefix` when notes are edited, so a row cannot turn
  "manual" and double count. A manual earned entry that overlaps an engine
  accrual is added as an `[adjustment]` (`MANUAL_ADJUSTMENT_PREFIX`) after the
  user confirms.

### Collected rows

- **A collected row is never rewritten.** Except on tie-in contracts, every
  wipe filters `collectionDate: null` and the engine only inserts. When a
  collected period recomputes to a different amount, the collected row stays
  and the difference is written as a separate uncollected row. The engine
  snapshots the contract's collected engine rows (id and `collectionDate`)
  before computing and rechecks inside the lock; a change throws
  `CollectedRowsChangedError` and the recompute retries (3 attempts). On
  tie-in contracts the accrual is the collection, so everything is wiped and
  rebuilt and nothing is reconciled.
- **The collected ledger** (`loadPreservedCollectedPeriods`) sums collected
  engine rows by `termPeriodKey` — `<termId>#<start date>|<end date>`. A
  term writer passes `legacyNotesPrefix` (its ` term:<id>` prefix) and
  `legacyTermId`, which folds that term's null-`termId` rows into the term.
  The spend writer has no `legacyTermId`: null-term `[auto-accrual]` and
  `[auto-true-up]` rows stay keyed to no term.
- **`reconcileWithCollected(candidates, ledger)`** turns a writer's recomputed
  periods (`AccrualCandidate`) into the rows to insert:
  - A collected entry is linked to every candidate period it overlaps by date
    and whose term matches. A null-term entry matches any term. Linked entries
    and candidates form overlap groups, so the match survives a contract
    extension or a moved start date that shifts the period boundaries.
  - A group with no collected entry inserts its candidates as computed
    (`emit: false` candidates are dropped).
  - A group with collected entries is netted as a whole: recomputed total
    minus collected total. Under half a cent, nothing is written.
  - Single-term group: one candidate, a positive difference and no collected
    entry on exactly that period → the candidate row is written for the
    remainder (` · less $X collected`). Anything else → one `[auto-true-up]`
    row for the signed difference, carrying the `termId`.
  - Multi-term group — a null-term collected entry that overlaps candidates of
    more than one term, which is the ambiguous legacy case — is netted once at
    contract level with `termId: null`, over the union of the group's dates:
    a `contract-level` accrual row when the difference is positive and no
    collected entry spans exactly that range, otherwise an `[auto-true-up]`.
  - A group is split at `asOf`. Candidates ending after `asOf` are open,
    the rest closed. A collected entry whose dates equal the open side's
    span goes to the open side; otherwise it goes to the side it overlaps
    on more distinct days (overlapping candidates of several terms count a
    day once; a tie goes to the open side when the entry ends after
    `asOf`). Each side is netted on its own, so a contract-level remainder
    that is collected and fed back in lands on the side that wrote it. The open side's remainder
    keeps the open period's own dates; the closed side's true-up or
    contract-level row ends no later than its latest closed candidate, so
    a wide legacy collected row that runs past today never produces a
    future `payPeriodEnd` (which the earned reducers would hide). A side
    with no collected entry emits its candidates as computed.
  - A collected entry that overlaps no recomputed period is logged with
    `console.error` and left alone.
- A term's wipe is `termAccrualWipe` — its own prefix plus the `[auto-true-up]`
  rows carrying its `termId`.

### Windows

- **`buildAccrualWindows`** builds the grid for one term. It starts at the
  later of the contract's effective date and the term's `effectiveStart`,
  anchors windows on the first of that month, and steps by the term's
  evaluation period (monthly 1, quarterly 3, semi-annual 6, otherwise 12
  months; `lifetime` is one window, written once the term has ended).
  `finalEnd` is the earlier of the contract's expiration and the term's
  `effectiveEnd`, at end of day UTC.
- **Final stub.** Once `finalEnd` has passed, the last partial window is
  emitted with `isStub: true`, `periodEnd = finalEnd` and
  `coverage = days covered ÷ days in the full window`. Before that, the
  partial window is `openTail` and term writers do not accrue it — they map
  `grid.windows` only.
- **Spend in a window is day-clipped**: rows are summed by `transactionDate`
  (or order / invoice date) between the window's start and end, not by whole
  months, so a stub counts only the days it covers.
- **Proration on a stub.** Dollar, unit and count thresholds are multiplied by
  `coverage` — `prorateTierLikes` for spend tiers, `prorateThresholds` for
  volume, PO and invoice tiers — and so is a growth baseline. Not prorated:
  the percent thresholds of compliance and market-share terms, and payouts —
  rates and fixed amounts pay as written.

### Spend basis

- **Vendor spend in scope.** A COG row counts toward a contract when its
  vendor is in the contract's vendor set (`contractVendorIds`) and it is
  unmatched or matched to that contract, at any `matchStatus`:
  `accrualSpendWhere({ id, vendorIds })`, plus the term's category scope and
  `cogFacilityWhere`. A row matched to another contract never counts; an
  unmatched row counts on every same-vendor contract whose scope covers it.
  The spend writer, the threshold writer (market-share percent-of-spend
  included), the COG-backed volume paths and the accrual timeline all use
  it; in memory, `isAccrualSpendRow`. Vendor surfaces read the other basis,
  `contractTaggedSpendWhere(contractId)` (contract id set, status
  `on_contract` / `price_variance`); `effectiveSpendBasis` forces it when
  there is no caller facility.
- **Carve-out writer pays matched rows only.** It uses `carveOutBasisWhere`:
  rows on the contract, or the contract's vendors' rows with no contract,
  and in both cases a status of `on_contract` / `price_variance`. An
  unmatched carved row counts toward the spend tier, is left out of the
  spend payout (it is carved), and earns no carve-out either.
  Because the carve-out basis and the contract-tagged basis depend on
  matching, re-match before recomputing.
- **Carve-outs: qualify on all spend in scope, pay on non-carved spend.**
  `loadCarveOutSpendExclusion` returns the contract's carved SKUs (pricing
  rows with a `carveOutPercent`, compared through `normalizeSku`) and the
  carve-out terms' date windows. A tier is selected on all spend in scope or
  units in the window, then the payout is scaled to the non-carved share
  (`paidShare`, `payableTierRebate`; `computeVolumeTierRebate`'s `paid`
  argument) — the carved SKUs are paid by the carve-out term and nowhere
  else. A `fixed_rebate` tier pays its full amount whatever the carved share.
- **Multi-facility contracts read every participating facility.**
  `contractAccrualFacilityIds(contract, callerFacilityId)` returns the owning
  facility followed by the `contractFacilities` links (the caller only when
  the contract has neither); `cogFacilityWhere(ids)` builds the filter for
  COG, PO and invoice queries. The engine, the metrics, the timeline and the
  contract read surfaces (`lib/actions/contracts/`) all use them, so the
  result does not depend on which facility triggered the recompute. Rows are
  written with `facilityId` set to the first id. Do not filter a contract's
  spend with the session facility's id.
- **PO writers count this contract's committed lines only.** `po.ts`
  (`po_rebate`) and `volume-po-writer.ts` (`volumeType: "purchase_order"`)
  read through `loadContractPurchaseOrders`
  (`lib/contracts/po-contract-lines.ts`): POs that are approved, sent or
  completed (`PO_COMMITTED_STATUSES`, the same set as PO stats and
  compliance), in the window, at any participating facility, from the
  term's vendors, and only the lines attributed to this contract — the
  line's own `contractId`, else the contract `resolveSkuContract` picks
  among those pricing its item on the order date (the PO's header contract
  when it is one of them). A PO
  counts once if any of its lines is on the contract; spend is the sum of
  those lines. Off-contract lines and other contracts' lines never count.
  Compliance reads the same attributed lines (`loadAttributedPOLines`) and
  additionally counts off-contract lines against every contract. A line
  priced on several contracts with no link to one of them is ambiguous and
  counts toward no contract, in compliance or rebates, until someone
  chooses.
- **The invoice writer** (`invoice.ts`, `payment_rebate`) counts the term's
  vendors' invoices in the window at any participating facility, except
  `cancelled` and void ones (`VOID_STATUS`).
- **Contract selection** uses `engineEligibleContractWhere()` (active,
  expiring, expired) plus the term's own date window — never
  `status: "active"`. Grouped contracts match on `vendorId` and
  `additionalVendorIds`.
- **Tier math is shared.** Use `resolveTier` / `tierBracketUpperBound`
  (`lib/rebates/engine/shared/determine-tier.ts`) and, for volume terms,
  `volume-tier-math.ts`. Stored `spendMax` never decides which tier applies.
  Scale tier values with `scaleRebateValueForEngine`; only `percent_of_spend`
  is a fraction.
- **A fixed-dollar tier pays only on a positive basis.** A `fixed_rebate`
  tier pays its amount for a window only when that window's qualifying basis
  is greater than zero: matched spend (after any growth baseline) for spend
  terms, units or PO / invoice counts for volume terms, and the window's
  matched contract spend for compliance and market-share terms. Zero or
  negative basis pays $0, even when the tier's floor is $0. The rule lives in
  `fixedTierPayout` / `fixedTierPays`
  (`lib/rebates/engine/shared/fixed-tier.ts`) and is applied by the
  cumulative and marginal engines, `computeRebateFromPrismaTiers`, the
  volume, PO and threshold writers, the market-share engine, the forecast,
  the utilization card, the open-period projection and the optimizer's
  what-if. Percent and per-unit tiers already pay $0 at zero basis. A
  projection at a hypothetical spend (a tier's ceiling, the next-tier step)
  uses `fixedTierProjectionBasis`: the larger of the current spend, the
  tier's floor and the smallest positive number, so a $0-floor fixed tier
  still projects its amount as the top-tier max while paying $0 at $0
  spend. The optimizer's compliance / market-share card gates the current
  tier's amount on the term's open-window matched spend
  (`loadTermOpenWindowSpend`), so a period that just opened shows $0 earned
  so far. Its next-tier amount and annual uplift are a labeled projection
  ("if spend lands this period"): the open window's spend run to the period
  end at its daily rate through the newest feed day (`tierReach`), with fixed tiers at
  their full amount. The projection is shown only when that reach is
  judgeable; otherwise the card says "Too early in the open period…" or
  "Waiting for recent purchase data", as the Calculations tabs do. The card
  loads through `loadContractThresholdOpportunities`
  (`lib/rebate-optimizer/threshold-opportunity-loader.ts`): it scopes the
  open window by `thresholdTermCategoryNames` (the term's categories, else
  the contract's product category, as `threshold.ts` does) and picks a
  market-share tier from the open window's own share
  (`loadOpenWindowMarketShare` → `computeWindowMarketShare`, which shares
  `computePerPeriodMarketShare`'s COG filter), not the stored
  `currentMarketShare`. The tier optimizer's market-share terms read the
  same share. Tier amounts go through the helpers `threshold.ts` uses
  (`lib/contracts/threshold-tier-payout.ts`): `marketShareTierPeriodPayment`
  for market-share tiers (`percent_of_spend` pays rate × paid spend after
  the growth baseline, per-unit pays paid units × rate, anything else is
  flat) and `thresholdTierPayout` for flat amounts, where a legacy
  `percent_of_spend` compliance tier reads as raw × 100 dollars. Pinned by
  `lib/rebate-optimizer/__tests__/threshold-card-ledger-parity.test.ts`.
- **SKUs** are compared through `normalizeSku`; carve-out pricing lines are
  deduplicated with `buildCarveOutLines` (`lib/contracts/carve-out-lines.ts`).

### Triggers

- **`recomputeAccrualsAfterCogChange(facilityIdOrIds, vendorIds, options)`**
  is the fan-out after any COG write (import, edit, delete, re-match,
  backfill, vendor mapping). Callers re-match
  first (`recomputeMatchStatusesForVendor`), then call it. It:
  1. refreshes stored metrics for each facility × vendor
     (`refreshContractMetricsForVendor`; each contract once), unless
     `refreshMetrics: false`;
  2. recomputes every engine-eligible contract of those facilities that
     covers those vendors. There is no narrowing to the contracts whose
     matches changed: an unmatched row, or one moving from unmatched to
     contract B, changes the spend of every sibling contract of the vendor.
     `includeContractIds` adds contracts regardless of vendor or status;
     `excludeContractIds` removes them;
  3. recomputes tie-in / capital shortfall ledgers and calls
     `invalidateFacilitiesAnalytics` for every facility participating in a
     selected contract.

  It does not throw for a failed contract. It returns an
  `AccrualRecomputeReport { recomputedContractIds, affectedFacilityIds,
  failures }`; pass it through `accrualRecomputeWarnings(report)` and return
  the result as `recomputeFailures` (see root `AGENTS.md`).
- **`refreshContractMetricsWithFacility(contractId, facilityId)`**
  (`lib/contracts/refresh-contract-metrics.ts`) takes the facility as an
  argument and reads no session, so a fan-out can run it on behalf of any
  participating facility (once per contract). Its read and its update are
  both scoped with `contractOwnershipWhere`. The `refreshContractMetrics`
  server action is the session-gated wrapper.
- `recomputeAccrualsAfterInvoiceChange(facilityId, vendorIds)` recomputes the
  engine-eligible contracts that facility owns (`facilityId`, not
  `contractFacilities` links) which cover those vendors and have a tiered
  `payment_rebate` term; it logs failures and returns nothing.
- **No `"use server"` in this directory.** These modules export sync helpers
  and types; the server-action wrappers live in `lib/actions/contracts/`.

## Adding a writer

1. Add the prefix constant to `auto-accrual-prefixes.ts` and to
   `AUTO_ACCRUAL_PREFIXES`.
2. Write `compute<X>AccrualForTerm(input): Promise<AccrualWrite>`, reads only.
   Take `facilityIds` and scope every query with `cogFacilityWhere`; COG spend
   goes through `accrualSpendWhere({ id, vendorIds })` with the term's
   category scope, and through the `carveOutExclusion` the engine passes if
   the term pays on spend or units.
3. Build the grid with `buildAccrualWindows` and return `noAccrualWrite()`
   when it is null. For each of `grid.windows`, prorate thresholds by
   `w.coverage` and produce an `AccrualCandidate` with `termId`, the window
   dates, and a row whose notes start with `<prefix> term:<termId>` and end
   with `stubWindowNote(w)`.
4. Load the ledger with `loadPreservedCollectedPeriods({ contractId,
   termIds: [term.id], legacyNotesPrefix, legacyTermId: term.id, isTieIn })`
   and return `{ wipe: termAccrualWipe(…), ...reconcileWithCollected(candidates,
   ledger) }`. Do not skip or filter collected periods yourself.
5. Export `recompute<X>AccrualForTerm` as
   `persistTermAccrualWrite(input.contractId, await compute…(input))`.
6. Dispatch it from `recomputeAccrualOnce` in `accrual-engine.ts`: push the
   result onto `termWrites`, rethrow on failure, and add the term type to
   `SPEND_WRITER_SKIP_TYPES` if the spend writer must not also accrue it.
7. If new source data should trigger it, extend `after-cog-change.ts` /
   `after-invoice-change.ts` or add a sibling.
8. Add a scenario with hand-computed expectations to
   `tests/support/scenarios.ts` (see `tests/AGENTS.md`) and unit tests beside
   `__tests__/accrual-atomic.test.ts`.

## Checking a change

A change here moves money. Besides the unit tests and the scenario suite,
refresh the production snapshot (`scripts/refresh-prod-snapshot.sh`), run a
full recompute against it before and after, and explain every row that
differs. `RUN_INTEGRATION=1` also runs
`lib/contracts/accrual-timeline/__tests__/timeline-ledger-parity.integration.test.ts`,
which checks that the timeline's earned total equals the ledger the engine
wrote.

Shipping an engine change does not move stored ledgers: `Rebate` rows change
only when a recompute runs. See "After an engine change" in root `AGENTS.md`.
