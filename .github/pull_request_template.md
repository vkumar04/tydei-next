## Spec

**Problem:** <!-- what is wrong or missing, and who sees it -->

**Behaviour:** <!-- what the change does, from the user's side -->

**Edge cases:** <!-- empty data, shared/grouped contracts, divisions, read-only tier, expired contracts, UOM mismatch, ... -->

**Acceptance tests:** <!-- the tests that prove it, and what each asserts -->

## Risk tags

- [ ] Money
- [ ] Tenant/division scope
- [ ] Auth/security
- [ ] Migration
- [ ] AI cost
- [ ] UI-only
- [ ] Copy

## Risk manifest

<!-- One line per tagged change. Vendor-facing fields: mark each identifying or financial. -->

| File:function | Tag | Vendor-facing fields (identifying / financial) |
|---|---|---|
| | | |

## Verification evidence

- [ ] `bunx tsc --noEmit`: 0 errors
- [ ] `bun run lint:ci`: 0 errors, 0 warnings
- [ ] `bunx vitest run --exclude '**/.claude/**' --exclude '**/.worktrees/**'`: green
- [ ] Playwright MCP smoke of the surfaces touched (console clean)
- [ ] `bun run test:e2e && bun run test:visual`: green
- [ ] Prod snapshot numbers before/after (Money changes)

<!-- paste output, counts, screenshots -->

## Post-deploy steps

<!-- recompute contracts, dispatch `gh workflow run synthesize-alerts.yml`, env vars, backfills; or "none" -->

## Invariants

- [ ] Every client-supplied id is scoped to the caller's facility or vendor (ownership helpers, `AND` around composed `OR`s)
- [ ] A vendor sees contract-derived numbers only when primary and in the contract's division, including through invoices, POs and error messages
- [ ] A SKU on two contracts resolves by one rule: explicit link, else the single in-force contract, else ambiguous; never closest price
- [ ] Declared units win over inferred units
- [ ] No fallback hides a variance
- [ ] Duplicates are refused before they consume quantity
- [ ] Decimal values are bounds-checked to the column's precision
- [ ] Business metrics come from the canonical reducer, not a new one
- [ ] SKUs compare through `normalizeSku`, categories through `canonicalizeCategoryName`
- [ ] User-facing errors return a `SafeResult`, never a thrown server render error
- [ ] Mutations gate on `requireCanMutate()` and multi-writes run in `prisma.$transaction`
- [ ] Migration timestamps are unique across open PRs and the migration was rehearsed on a restored dump
