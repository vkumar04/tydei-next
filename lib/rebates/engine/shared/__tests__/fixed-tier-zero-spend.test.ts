import { describe, expect, it } from "vitest"
import { calculateCumulativeRebate } from "@/lib/rebates/engine/shared/cumulative"
import { calculateMarginalRebate } from "@/lib/rebates/engine/shared/marginal"
import { fixedTierPayout, fixedTierPays, fixedTierProjectionBasis } from "@/lib/rebates/engine/shared/fixed-tier"
import { calculateRebate, computeRebateFromPrismaTiers, type TierLike } from "@/lib/rebates/calculate"
import { computeRebateUplift } from "@/lib/rebate-optimizer/engine"
import {
  computeMarginalVolumeRebate,
  computeVolumeTierRebate,
  normalizeVolumeTiers,
} from "@/lib/contracts/recompute/volume-tier-math"
import { buildEvaluationPeriodAccruals } from "@/lib/contracts/accrual"
import { openPeriodTierStep, payableRebateAtSpend } from "@/lib/contracts/open-period-payable"
import {
  opportunityTierRateLabel,
  projectAdditionalSpend,
  whatIfPayableAtSpend,
  whatIfTopTierPayableAtSpend,
  type OpportunityWhatIf,
} from "@/lib/rebate-optimizer/what-if"
import { computeRebateForecast } from "@/lib/contracts/rebate-forecast-engine"
import { calculateRebateUtilization } from "@/lib/contracts/performance"
import type { RebateTier } from "@/lib/rebates/engine/types"
import type { ContractTier } from "@/lib/generated/prisma/client"

const engineTiers: RebateTier[] = [
  { tierNumber: 1, thresholdMin: 0, thresholdMax: 49_999, rebateValue: 0, fixedRebateAmount: 1_000 },
  { tierNumber: 2, thresholdMin: 50_000, thresholdMax: null, rebateValue: 0, fixedRebateAmount: 5_000 },
]

const tierLikes: TierLike[] = [
  { tierNumber: 1, spendMin: 0, spendMax: 49_999, rebateValue: 0, fixedRebateAmount: 1_000 },
  { tierNumber: 2, spendMin: 50_000, spendMax: null, rebateValue: 0, fixedRebateAmount: 5_000 },
]

const NON_POSITIVE = [0, -2_500]

describe("fixed tier payout rule", () => {
  it("pays only when the basis is greater than zero", () => {
    expect(fixedTierPays(0)).toBe(false)
    expect(fixedTierPays(-1)).toBe(false)
    expect(fixedTierPays(Number.NaN)).toBe(false)
    expect(fixedTierPays(0.01)).toBe(true)
    expect(fixedTierPayout(1_000, 0)).toBe(0)
    expect(fixedTierPayout(1_000, 10)).toBe(1_000)
  })
})

describe.each(NON_POSITIVE)("a $0-floor fixed tier at %d spend pays $0", (spend) => {
  it("in the cumulative engine", () => {
    expect(calculateCumulativeRebate(spend, engineTiers, "EXCLUSIVE").rebate).toBe(0)
  })

  it("in the marginal engine", () => {
    expect(calculateMarginalRebate(spend, engineTiers, "EXCLUSIVE").totalRebate).toBe(0)
  })

  it("in the spend calculators", () => {
    expect(calculateRebate(spend, tierLikes, "cumulative").rebateEarned).toBe(0)
    expect(calculateRebate(spend, tierLikes, "marginal").rebateEarned).toBe(0)
    const prismaTiers = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 1_000, rebateType: "fixed_rebate" },
    ] as unknown as Pick<ContractTier, "tierNumber" | "spendMin" | "spendMax" | "rebateValue" | "rebateType">[]
    expect(computeRebateFromPrismaTiers(spend, prismaTiers).rebateEarned).toBe(0)
  })

  it("in the spend writer's evaluation windows", () => {
    const window = {
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-03-31T23:59:59.999Z"),
      coverage: 1,
      isStub: false,
    }
    for (const method of ["cumulative", "marginal"] as const) {
      const [bucket] = buildEvaluationPeriodAccruals([], tierLikes, method, "quarterly", window.periodStart, {
        windows: [window],
        spendForWindow: () => spend,
      })
      expect(bucket!.rebateEarned).toBe(0)
    }
  })

  it("in the timeline projection and the tier step", () => {
    for (const method of ["cumulative", "marginal"] as const) {
      expect(payableRebateAtSpend({ tierSpend: spend, tiers: tierLikes, method, share: 1 }).payable).toBe(0)
      expect(openPeriodTierStep({ tierSpend: spend, share: 1 }, tierLikes, method).currentPayable).toBe(0)
    }
  })

  it("in the optimizer uplift and the what-if", () => {
    expect(computeRebateUplift(spend, 0, engineTiers, "CUMULATIVE", "EXCLUSIVE").currentRebate).toBe(0)
    expect(computeRebateUplift(spend, 0, engineTiers, "MARGINAL", "EXCLUSIVE").currentRebate).toBe(0)
    const whatIf: OpportunityWhatIf = {
      tiers: tierLikes.map((t) => ({
        tierNumber: t.tierNumber,
        spendMin: Number(t.spendMin),
        rebateValue: 0,
        fixedRebateAmount: t.fixedRebateAmount ?? null,
      })),
      method: "cumulative",
      share: 1,
    }
    expect(whatIfPayableAtSpend(whatIf, spend).payable).toBe(0)
  })

  it("in the volume writer", () => {
    const tiers = normalizeVolumeTiers([
      { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 750, rebateType: "fixed_rebate" },
    ])
    expect(computeVolumeTierRebate(tiers, spend, 0, "cumulative").rebateEarned).toBe(0)
    expect(computeMarginalVolumeRebate(tiers, spend, 0)).toBe(0)
  })

  it("in the utilization card", () => {
    const flat: TierLike[] = [{ tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0, fixedRebateAmount: 1_000 }]
    const u = calculateRebateUtilization(spend, flat)
    expect(u.actualRebate).toBe(0)
  })
})

describe.each(NON_POSITIVE)("a $0-floor fixed tier at %d spend projects its amount as the top-tier max", (spend) => {
  const flat: TierLike[] = [{ tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0, fixedRebateAmount: 1_000 }]

  it("on the utilization card, while the rebate at current spend stays $0", () => {
    const u = calculateRebateUtilization(spend, flat)
    expect(u.actualRebate).toBe(0)
    expect(u.maxPossibleRebate).toBe(1_000)
    expect(u.missedRebate).toBe(1_000)
    expect(u.utilizationPct).toBe(0)
  })

  it("in the optimizer's top-tier what-if, while the what-if at current spend stays $0", () => {
    const zeroTop: OpportunityWhatIf = {
      tiers: [{ tierNumber: 1, spendMin: 0, rebateValue: 0, fixedRebateAmount: 1_000 }],
      method: "cumulative",
      share: 1,
    }
    expect(whatIfPayableAtSpend(zeroTop, spend).payable).toBe(0)
    expect(whatIfTopTierPayableAtSpend(zeroTop, spend)).toBe(1_000)
  })
})

describe("the top-tier projection basis", () => {
  it("is the larger of spend and the tier floor, and always positive", () => {
    expect(fixedTierProjectionBasis(0, 0)).toBeGreaterThan(0)
    expect(fixedTierProjectionBasis(-5, 0)).toBeGreaterThan(0)
    expect(fixedTierProjectionBasis(10, 50)).toBe(50)
    expect(fixedTierProjectionBasis(80, 50)).toBe(80)
  })
})

describe("a $0-floor fixed tier with positive spend still pays its fixed amount", () => {
  it("in every engine", () => {
    expect(calculateCumulativeRebate(10_000, engineTiers, "EXCLUSIVE").rebate).toBe(1_000)
    expect(calculateCumulativeRebate(80_000, engineTiers, "EXCLUSIVE").rebate).toBe(5_000)
    expect(calculateMarginalRebate(10_000, engineTiers, "EXCLUSIVE").totalRebate).toBe(1_000)
    expect(calculateMarginalRebate(80_000, engineTiers, "EXCLUSIVE").totalRebate).toBe(6_000)
    expect(calculateRebate(10_000, tierLikes, "cumulative").rebateEarned).toBe(1_000)
    expect(payableRebateAtSpend({ tierSpend: 80_000, tiers: tierLikes, method: "cumulative", share: 0.25 }).payable).toBe(5_000)
    const tiers = normalizeVolumeTiers([
      { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 750, rebateType: "fixed_rebate" },
    ])
    expect(computeVolumeTierRebate(tiers, 3, 300, "cumulative").rebateEarned).toBe(750)
    expect(computeMarginalVolumeRebate(tiers, 3, 300)).toBe(750)
  })

  it("labels the calculator's new tier with its fixed amount", () => {
    const whatIf: OpportunityWhatIf = {
      tiers: tierLikes.map((t) => ({
        tierNumber: t.tierNumber,
        spendMin: Number(t.spendMin),
        rebateValue: 0,
        fixedRebateAmount: t.fixedRebateAmount ?? null,
      })),
      method: "cumulative",
      share: 1,
    }
    const step = projectAdditionalSpend({ currentSpend: 10_000, whatIf }, 60_000)!
    expect(step.newTierFixedAmount).toBe(5_000)
    expect(opportunityTierRateLabel(step.newRebatePercent, step.newTierFixedAmount)).toBe("$5,000 flat")
  })

  it("in the what-if calculator, from zero spend up into the tier", () => {
    const whatIf: OpportunityWhatIf = {
      tiers: tierLikes.map((t) => ({
        tierNumber: t.tierNumber,
        spendMin: Number(t.spendMin),
        rebateValue: 0,
        fixedRebateAmount: t.fixedRebateAmount ?? null,
      })),
      method: "cumulative",
      share: 1,
    }
    const step = projectAdditionalSpend({ currentSpend: 0, whatIf }, 60_000)!
    expect(step.newTier).toBe(2)
    expect(step.newRebate).toBe(5_000)
    expect(step.increase).toBe(5_000)
    expect(whatIfTopTierPayableAtSpend(whatIf, 0)).toBe(5_000)
  })
})

describe("the forecast books a fixed tier only once year-to-date spend is positive", () => {
  it("skips zero-spend months and books the fixed amount when spend arrives", () => {
    const monthlySpend = new Map([
      ["2026-01", 0],
      ["2026-02", 0],
      ["2026-03", 0],
      ["2026-04", 20_000],
    ])
    const forecast = computeRebateForecast({
      monthlySpend,
      forecastMonths: 0,
      terms: [
        {
          id: "t-1",
          termType: "spend_rebate",
          evaluationPeriod: "annual",
          tiers: [{ tierNumber: 1, spendMin: 0, rebateValue: 1_000, rebateType: "fixed_rebate" }],
        },
      ] as unknown as Parameters<typeof computeRebateForecast>[0]["terms"],
    })
    expect(forecast.history.map((p) => p.rebateForPeriod)).toEqual([0, 0, 0, 1_000])
  })
})
