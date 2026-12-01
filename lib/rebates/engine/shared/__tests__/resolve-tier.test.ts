import { describe, expect, it } from "vitest"
import {
  determineTier,
  resolveTier,
  resolveTierBy,
  tierBracketUpperBound,
} from "../determine-tier"
import { calculateCumulativeRebate } from "../cumulative"
import { calculateMarginalRebate } from "../marginal"
import { calculateMarketShareRebate } from "../../market-share-rebate"
import type {
  MarketShareRebateConfig,
  RebateTier,
  TierBoundaryRule,
} from "../../types"
import {
  computeMarginalVolumeRebate,
  computeVolumeTierRebate,
  selectAchievedVolumeTier,
  type NormalizedVolumeTier,
} from "@/lib/contracts/recompute/volume-tier-math"
import { computeRebateFromPrismaTiers } from "@/lib/rebates/calculate"
import { Prisma } from "@/lib/generated/prisma/client"

const t = (
  tierNumber: number,
  thresholdMin: number,
  thresholdMax: number | null,
  rebateValue: number,
): RebateTier => ({ tierNumber, thresholdMin, thresholdMax, rebateValue })

const spendLadder = [
  t(1, 0, 5_499_999, 2),
  t(2, 5_500_000, 5_999_999, 3),
  t(3, 6_000_000, null, 4),
]

const shareLadder = [t(1, 50, 59, 1), t(2, 60, 69, 2), t(3, 70, null, 3)]

const cappedTop = [t(1, 0, 100_000, 2), t(2, 100_000, 500_000, 4)]

const volumeLadder = [t(1, 0, 10, 1), t(2, 10, 20, 2), t(3, 20, 40, 3)]

const flooredLadder = [t(1, 1_000, 1_999, 2), t(2, 2_000, null, 3)]

describe("resolveTier boundary table", () => {
  const cases: Array<{
    name: string
    ladder: RebateTier[]
    value: number
    rule: TierBoundaryRule
    expected: number | null
  }> = [
    { name: "spend at tier 1 min", ladder: spendLadder, value: 0, rule: "EXCLUSIVE", expected: 1 },
    { name: "spend at tier 2 min", ladder: spendLadder, value: 5_500_000, rule: "EXCLUSIVE", expected: 2 },
    { name: "spend at tier 2 min, INCLUSIVE", ladder: spendLadder, value: 5_500_000, rule: "INCLUSIVE", expected: 1 },
    { name: "spend at tier 1 stored max", ladder: spendLadder, value: 5_499_999, rule: "EXCLUSIVE", expected: 1 },
    { name: "spend between tier 1 max and tier 2 min", ladder: spendLadder, value: 5_499_999.5, rule: "EXCLUSIVE", expected: 1 },
    { name: "spend between tier 1 max and tier 2 min, INCLUSIVE", ladder: spendLadder, value: 5_499_999.5, rule: "INCLUSIVE", expected: 1 },
    { name: "spend between tier 2 max and tier 3 min", ladder: spendLadder, value: 5_999_999.99, rule: "EXCLUSIVE", expected: 2 },
    { name: "spend at tier 3 min", ladder: spendLadder, value: 6_000_000, rule: "EXCLUSIVE", expected: 3 },
    { name: "spend at tier 3 min, INCLUSIVE", ladder: spendLadder, value: 6_000_000, rule: "INCLUSIVE", expected: 2 },
    { name: "spend just above tier 3 min, INCLUSIVE", ladder: spendLadder, value: 6_000_000.01, rule: "INCLUSIVE", expected: 3 },
    { name: "share 59.4 on 50-59/60-69/70+", ladder: shareLadder, value: 59.4, rule: "EXCLUSIVE", expected: 1 },
    { name: "share 69.9 on 50-59/60-69/70+", ladder: shareLadder, value: 69.9, rule: "EXCLUSIVE", expected: 2 },
    { name: "share exactly 60", ladder: shareLadder, value: 60, rule: "EXCLUSIVE", expected: 2 },
    { name: "share exactly 60, INCLUSIVE", ladder: shareLadder, value: 60, rule: "INCLUSIVE", expected: 1 },
    { name: "share 49.9 below first min", ladder: shareLadder, value: 49.9, rule: "EXCLUSIVE", expected: null },
    { name: "share 100 above top", ladder: shareLadder, value: 100, rule: "EXCLUSIVE", expected: 3 },
    { name: "capped top tier exceeded", ladder: cappedTop, value: 600_000, rule: "EXCLUSIVE", expected: 2 },
    { name: "capped top tier at stored max", ladder: cappedTop, value: 500_000, rule: "EXCLUSIVE", expected: 2 },
    { name: "volume count 40 on 0-10/10-20/20-40", ladder: volumeLadder, value: 40, rule: "EXCLUSIVE", expected: 3 },
    { name: "volume count 41 above top max", ladder: volumeLadder, value: 41, rule: "EXCLUSIVE", expected: 3 },
    { name: "volume count 10 at tier 2 min", ladder: volumeLadder, value: 10, rule: "EXCLUSIVE", expected: 2 },
    { name: "volume count 10, INCLUSIVE", ladder: volumeLadder, value: 10, rule: "INCLUSIVE", expected: 1 },
    { name: "below a non-zero first min", ladder: flooredLadder, value: 999, rule: "EXCLUSIVE", expected: null },
    { name: "at a non-zero first min, INCLUSIVE", ladder: flooredLadder, value: 1_000, rule: "INCLUSIVE", expected: null },
    { name: "between floored tier 1 max and tier 2 min", ladder: flooredLadder, value: 1_999.5, rule: "EXCLUSIVE", expected: 1 },
  ]

  for (const c of cases) {
    it(`${c.name} → ${c.expected ?? "none"} (${c.rule})`, () => {
      expect(resolveTier(c.value, c.ladder, c.rule)?.tierNumber ?? null).toBe(
        c.expected,
      )
      expect(
        determineTier(c.value, c.ladder, c.rule)?.tierNumber ?? null,
      ).toBe(c.expected)
    })
  }

  it("is order-independent", () => {
    const shuffled = [spendLadder[2]!, spendLadder[0]!, spendLadder[1]!]
    expect(resolveTier(5_499_999.5, shuffled, "EXCLUSIVE")?.tierNumber).toBe(1)
    expect(resolveTier(7_000_000, shuffled, "EXCLUSIVE")?.tierNumber).toBe(3)
  })

  it("returns null for an empty ladder", () => {
    expect(resolveTier(100, [], "EXCLUSIVE")).toBeNull()
  })

  it("resolveTierBy reads thresholds through the accessor", () => {
    const rows = [
      { id: "a", spendMin: "0" },
      { id: "b", spendMin: "5500000" },
    ]
    expect(
      resolveTierBy(5_499_999.5, rows, (r) => Number(r.spendMin), "EXCLUSIVE")
        ?.id,
    ).toBe("a")
  })

  it("tierBracketUpperBound is the next min, Infinity for the top tier", () => {
    expect(tierBracketUpperBound(spendLadder, 0)).toBe(5_500_000)
    expect(tierBracketUpperBound(spendLadder, 1)).toBe(6_000_000)
    expect(tierBracketUpperBound(spendLadder, 2)).toBe(Infinity)
  })
})

describe("cumulative and marginal share one bracket definition", () => {
  const values = [
    0, 1, 2_500_000, 5_499_999, 5_499_999.5, 5_500_000, 5_750_000,
    5_999_999.5, 6_000_000, 9_000_000,
  ]

  for (const value of values) {
    it(`at ${value} the last marginal bracket is the cumulative tier`, () => {
      const cumulative = calculateCumulativeRebate(value, spendLadder, "EXCLUSIVE")
      const marginal = calculateMarginalRebate(value, spendLadder, "EXCLUSIVE")
      const lastBracket = marginal.brackets[marginal.brackets.length - 1]
      const atBracketStart = spendLadder.some(
        (tier) => tier.thresholdMin === value && tier.tierNumber > 1,
      )
      if (value === 0) {
        expect(marginal.brackets).toHaveLength(0)
        return
      }
      expect(cumulative.tier).not.toBeNull()
      if (atBracketStart) {
        expect(lastBracket?.tierNumber).toBe(cumulative.tier!.tierNumber - 1)
      } else {
        expect(lastBracket?.tierNumber).toBe(cumulative.tier!.tierNumber)
      }
    })
  }

  it("marginal bracket spend sums to the whole value with no gap dollars lost", () => {
    const marginal = calculateMarginalRebate(5_999_999.5, spendLadder, "EXCLUSIVE")
    const total = marginal.brackets.reduce((s, b) => s + b.bracketSpend, 0)
    expect(total).toBeCloseTo(5_999_999.5, 6)
    expect(marginal.totalRebate).toBeCloseTo(
      5_500_000 * 0.02 + 499_999.5 * 0.03,
      6,
    )
  })

  it("marginal above a capped top tier keeps earning at the top rate", () => {
    const marginal = calculateMarginalRebate(600_000, cappedTop, "EXCLUSIVE")
    expect(marginal.totalRebate).toBeCloseTo(100_000 * 0.02 + 500_000 * 0.04, 6)
    expect(calculateCumulativeRebate(600_000, cappedTop, "EXCLUSIVE").rebate).toBeCloseTo(
      600_000 * 0.04,
      6,
    )
  })

  it("market-share marginal brackets span to the next tier's min, not the stored max", () => {
    const config: MarketShareRebateConfig = {
      type: "MARKET_SHARE_REBATE",
      method: "MARGINAL",
      boundaryRule: "EXCLUSIVE",
      tiers: shareLadder,
    }
    const result = calculateMarketShareRebate(config, {
      purchases: [],
      totalSpend: 650_000,
      totalCategorySpend: 1_000_000,
      vendorCategorySpend: 650_000,
    })
    expect(result.tierResult?.tier.tierNumber).toBe(2)
    const brackets = result.tierResult?.bracketBreakdown ?? []
    const sharePoints = brackets.map((b) => (b.bracketSpend / 650_000) * 100)
    expect(sharePoints[0]).toBeCloseTo(10, 6)
    expect(sharePoints[1]).toBeCloseTo(5, 6)
  })
})

describe("volume tier selection agrees with the engine resolver", () => {
  const normalized: NormalizedVolumeTier[] = [
    { tierNumber: 1, tierName: null, thresholdMin: 0, thresholdMax: 10, rebateValue: 5, rebateType: "fixed_rebate_per_unit" },
    { tierNumber: 2, tierName: null, thresholdMin: 10, thresholdMax: 20, rebateValue: 7, rebateType: "fixed_rebate_per_unit" },
    { tierNumber: 3, tierName: null, thresholdMin: 20, thresholdMax: 40, rebateValue: 9, rebateType: "fixed_rebate_per_unit" },
  ]

  for (const count of [0, 5, 10, 19, 20, 39, 40, 41, 500]) {
    it(`count ${count} matches determineTier`, () => {
      const engine = determineTier(count, volumeLadder, "EXCLUSIVE")
      expect(selectAchievedVolumeTier(normalized, count)?.tierNumber ?? null).toBe(
        engine?.tierNumber ?? null,
      )
    })
  }

  it("count 40 on 0-10/10-20/20-40 earns tier 3, not tier 1", () => {
    const { achieved, rebateEarned } = computeVolumeTierRebate(normalized, 40, 0)
    expect(achieved?.tierNumber).toBe(3)
    expect(rebateEarned).toBe(360)
  })

  it("volume gap ladder 0-9/10-19 keeps 9.5 units in tier 1", () => {
    const gap = normalized.map((n, i) => ({
      ...n,
      thresholdMax: i === 2 ? null : n.thresholdMin + 9,
    }))
    expect(selectAchievedVolumeTier(gap, 9.5)?.tierNumber).toBe(1)
  })
})

describe("computeRebateFromPrismaTiers uses the shared resolver", () => {
  const d = (n: number) => new Prisma.Decimal(n)
  const prismaTiers = (
    rebateType: "percent_of_spend" | "fixed_rebate" | "fixed_rebate_per_unit",
    values: [number, number, number],
  ) => [
    { tierNumber: 1, spendMin: d(0), spendMax: d(5_499_999), rebateValue: d(values[0]), rebateType },
    { tierNumber: 2, spendMin: d(5_500_000), spendMax: d(5_999_999), rebateValue: d(values[1]), rebateType },
    { tierNumber: 3, spendMin: d(6_000_000), spendMax: null, rebateValue: d(values[2]), rebateType },
  ]

  it("percent_of_spend in the gap pays the lower tier rate", () => {
    const r = computeRebateFromPrismaTiers(
      5_499_999.5,
      prismaTiers("percent_of_spend", [0.02, 0.03, 0.04]),
    )
    expect(r.tierAchieved).toBe(1)
    expect(r.rebateEarned).toBeCloseTo(109_999.99, 6)
  })

  it("fixed_rebate in the gap pays the lower tier's dollars", () => {
    const r = computeRebateFromPrismaTiers(
      5_999_999.5,
      prismaTiers("fixed_rebate", [10_000, 20_000, 30_000]),
    )
    expect(r.tierAchieved).toBe(2)
    expect(r.rebateEarned).toBe(20_000)
  })

  it("fixed_rebate_per_unit resolves the tier but earns nothing on a spend basis", () => {
    const r = computeRebateFromPrismaTiers(
      7_000_000,
      prismaTiers("fixed_rebate_per_unit", [1, 2, 3]),
    )
    expect(r.tierAchieved).toBe(3)
    expect(r.rebateEarned).toBe(0)
  })
})

describe("marginal volume rebates pay each unit at its own bracket rate", () => {
  const ladder: NormalizedVolumeTier[] = [
    { tierNumber: 1, tierName: null, thresholdMin: 0, thresholdMax: 9, rebateValue: 10, rebateType: "fixed_rebate_per_unit" },
    { tierNumber: 2, tierName: null, thresholdMin: 10, thresholdMax: 24, rebateValue: 15, rebateType: "fixed_rebate_per_unit" },
    { tierNumber: 3, tierName: null, thresholdMin: 25, thresholdMax: null, rebateValue: 20, rebateType: "fixed_rebate_per_unit" },
  ]

  it("30 units on 0-9/10-24/25+ earns 10x$10 + 15x$15 + 5x$20 = $425, not 30x$20", () => {
    const { achieved, rebateEarned } = computeVolumeTierRebate(ladder, 30, 3_000, "marginal")
    expect(achieved?.tierNumber).toBe(3)
    expect(rebateEarned).toBe(425)
    expect(computeVolumeTierRebate(ladder, 30, 3_000, "cumulative").rebateEarned).toBe(600)
  })

  it("prorates bucket spend across brackets for percent tiers", () => {
    const pctLadder = ladder.map((t, i) => ({ ...t, rebateType: "percent_of_spend", rebateValue: [0.01, 0.02, 0.04][i]! }))
    expect(computeMarginalVolumeRebate(pctLadder, 30, 3_000)).toBeCloseTo(1_000 * 0.01 + 1_500 * 0.02 + 500 * 0.04, 10)
  })

  it("matches cumulative inside the first bracket", () => {
    expect(computeVolumeTierRebate(ladder, 7, 700, "marginal").rebateEarned).toBe(70)
  })
})
