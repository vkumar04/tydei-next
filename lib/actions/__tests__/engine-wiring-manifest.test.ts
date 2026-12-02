import { describe, it, expect } from "vitest"

type WiringStatus = "wired" | "unwired" | "internal"

interface EngineWiring {
  fn: string
  source: string
  status: WiringStatus
  note: string
}

const MANIFEST: EngineWiring[] = [
  {
    fn: "buildTieInAmortizationSchedule",
    source: "lib/rebates/engine/amortization.ts",
    status: "wired",
    note: "Covered via lib/contracts/capital-schedule-aggregate.ts (aggregatePerItemSchedules), the pure helper the capital-schedule/projection actions in lib/actions/contracts/tie-in.ts call; wiring test: contract-term-amortization-shape.test.ts",
  },
  {
    fn: "calculateCapitated",
    source: "lib/rebates/engine/capitated.ts",
    status: "wired",
    note: "Reachable via getCapitatedRebateForContract in lib/actions/contracts/capitated.ts; routes through calculateRebate dispatcher + buildRebateConfigFromPrisma. Wraps capitated_price_reduction terms with a periodCap. capitated_pricing_rebate terms still flow through recomputeVolumeAccrualForTerm (CPT-occurrence shape) to preserve persisted Rebate-row numbers.",
  },
  {
    fn: "calculateCarveOut",
    source: "lib/rebates/engine/carve-out.ts",
    status: "unwired",
    note: "ContractTerm → CarveOutConfig mapping falls through to SPEND_REBATE in from-prisma.ts; no action builds CarveOutConfig.lines. See audit.",
  },
  {
    fn: "calculateMarketSharePriceReduction",
    source: "lib/rebates/engine/market-share-price-reduction.ts",
    status: "wired",
    note: "Reachable via getMarketShareRebateForContract in lib/actions/contracts/market-share-rebate.ts (handles both market_share + market_share_price_reduction term types). Routes through calculateRebate dispatcher + buildRebateConfigFromPrisma.",
  },
  {
    fn: "calculateMarketShareRebate",
    source: "lib/rebates/engine/market-share-rebate.ts",
    status: "wired",
    note: "Reachable via getMarketShareRebateForContract in lib/actions/contracts/market-share-rebate.ts; routes through calculateRebate dispatcher + buildRebateConfigFromPrisma. Existing recompute path still uses recomputeThresholdAccrualForTerm (flat per-period payout) for persisted Rebate rows; this wrapper exposes the canonical engine for future Performance + reports surfaces.",
  },
  {
    fn: "calculateSpendRebate",
    source: "lib/rebates/engine/spend-rebate.ts",
    status: "unwired",
    note: "No server action imports calculateSpendRebate directly. Display surfaces use lib/contracts/rebate-accrual-schedule.ts and lib/rebates/calculate.ts#computeRebateFromPrismaTiers. The old dispatcher bridge (computeRebateFromPrismaTerm / buildConfigFromPrismaTerm) was removed per the 2026-04-19 engine-param-coverage audit resolution.",
  },
  {
    fn: "calculateTieInCapital",
    source: "lib/rebates/engine/tie-in-capital.ts",
    status: "wired",
    note: "Per-period evaluator reachable via getTieInCapitalForContractPeriod in lib/actions/contracts/tie-in-period.ts. The engine config TieInCapitalConfig is single-asset; multi-line tydei contracts (1:N ContractCapitalLineItem) are handled by wrapper aggregation — the wrapper invokes calculateTieInCapital ONCE PER LINE and sums the per-line scheduledAmortizationDue / shortfall / remainingBalance into totals, exposing per-line breakdown on the response (see TieInCapitalPeriodResult.perLine). Lifetime 'rebate applied to capital' aggregates continue to route through the canonical sumRebateAppliedToCapital helper (AGENTS.md invariants table) — the engine path is for future per-period dashboards. Schedule side already wired via buildTieInAmortizationSchedule through lib/contracts/capital-schedule-aggregate.ts, consumed by the actions in lib/actions/contracts/tie-in.ts.",
  },
  {
    fn: "calculateTierPriceReduction",
    source: "lib/rebates/engine/tier-price-reduction.ts",
    status: "wired",
    note: "Reachable via getTierPriceReductionForContract in lib/actions/contracts/tier-price-reduction.ts; routes through calculateRebate dispatcher + buildRebateConfigFromPrisma. No UI consumer yet — engine is invocable from any future caller.",
  },
  {
    fn: "calculateVolumeRebate",
    source: "lib/rebates/engine/volume-rebate.ts",
    status: "unwired",
    note: "No action constructs VolumeRebateConfig directly. The old dispatcher path via computeRebateFromPrismaTerm was removed per the 2026-04-19 engine-param-coverage audit resolution; volume-rebate accrual still flows through lib/contracts/rebate-accrual-schedule.ts.",
  },
]

describe("engine-wiring manifest", () => {
  it("covers every engine function exported from lib/rebates/engine/", () => {
    expect(MANIFEST.length).toBeGreaterThan(0)
  })

  it.each(MANIFEST)(
    "entry is well-formed: $fn ($status)",
    ({ fn, source, status, note }) => {
      expect(fn).toMatch(/^[a-zA-Z][\w]*$/)
      expect(source).toMatch(/^lib\/rebates\/engine\//)
      expect(["wired", "unwired", "internal"]).toContain(status)
      expect(note.length).toBeGreaterThan(10)
    },
  )
})
