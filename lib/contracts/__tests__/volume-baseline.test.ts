import { describe, it, expect } from "vitest"
import {
  computeVolumeTierRebate,
  type NormalizedVolumeTier,
} from "@/lib/contracts/recompute/volume-tier-math"
import { volumeGrowthBaseline } from "@/lib/contracts/recompute/volume-shared"
import { calculateRebate } from "@/lib/rebates/engine"
import type { PurchaseRecord, VolumeRebateConfig } from "@/lib/rebates/engine/types"
import {
  createTermSchemaWithTierCheck,
  termFormSchemaWithTierCheck,
} from "@/lib/validators/contract-terms"
import { supportsRebateMethodChoice } from "@/lib/contracts/rebate-method-support"

const perProcedure = (thresholdMin: number, rebateValue: number): NormalizedVolumeTier => ({
  tierNumber: 1,
  tierName: null,
  thresholdMin,
  thresholdMax: null,
  rebateValue,
  rebateType: "per_procedure_rebate",
})

function procedures(n: number): PurchaseRecord[] {
  return Array.from({ length: n }, (_, i) => ({
    referenceNumber: `case:${i}|cpt:27447`,
    quantity: 1,
    unitPrice: 0,
    extendedPrice: 0,
    purchaseDate: new Date("2026-03-01T00:00:00Z"),
    cptCode: "27447",
    caseId: `case-${i}`,
  }))
}

function cptEngine(input: {
  count: number
  method: "CUMULATIVE" | "MARGINAL"
  thresholdMin: number
  baseline: number
}): number {
  const config: VolumeRebateConfig = {
    type: "VOLUME_REBATE",
    method: input.method,
    boundaryRule: "EXCLUSIVE",
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        thresholdMin: input.thresholdMin,
        thresholdMax: null,
        rebateValue: 800 * 100,
        fixedRebateAmount: null,
      },
    ],
    cptCodes: ["27447"],
    baselineType: input.baseline > 0 ? "NEGOTIATED_FIXED" : "NONE",
    negotiatedBaseline: input.baseline > 0 ? input.baseline : null,
    growthOnly: input.baseline > 0,
    fixedRebatePerOccurrence: null,
  }
  return calculateRebate(config, { purchases: procedures(input.count), totalSpend: 0 }).rebateEarned
}

describe("volumeGrowthBaseline", () => {
  it("applies only to a growth term with a positive baseline", () => {
    expect(volumeGrowthBaseline({ volumeBaseline: 50, growthOnly: true })).toBe(50)
    expect(volumeGrowthBaseline({ volumeBaseline: 50, growthOnly: false })).toBe(0)
    expect(volumeGrowthBaseline({ volumeBaseline: null, growthOnly: true })).toBe(0)
    expect(volumeGrowthBaseline({ volumeBaseline: 0, growthOnly: true })).toBe(0)
    expect(volumeGrowthBaseline({})).toBe(0)
  })

  it("is prorated on a stub window like the tier thresholds", () => {
    expect(volumeGrowthBaseline({ volumeBaseline: 60, growthOnly: true }, 0.5)).toBe(30)
    expect(volumeGrowthBaseline({ volumeBaseline: 60, growthOnly: true }, 1.4)).toBe(60)
  })
})

describe("volume rebate above a baseline", () => {
  it("leaves a term without a baseline exactly as before", () => {
    const tiers = [perProcedure(0, 800)]
    expect(computeVolumeTierRebate(tiers, 62, 0, "cumulative")).toEqual(
      computeVolumeTierRebate(tiers, 62, 0, "cumulative", { count: 62, spend: 0 }, 0),
    )
    expect(computeVolumeTierRebate(tiers, 62, 0, "cumulative").rebateEarned).toBe(62 * 800)
    expect(computeVolumeTierRebate(tiers, 62, 0, "marginal").rebateEarned).toBe(62 * 800)
  })

  it("pays MAKO's $800 per procedure only above the baseline count (marginal, tier at the baseline)", () => {
    const tiers = [perProcedure(50, 800)]
    expect(computeVolumeTierRebate(tiers, 62, 0, "marginal").rebateEarned).toBe(12 * 800)
    expect(computeVolumeTierRebate(tiers, 50, 0, "marginal").rebateEarned).toBe(0)
    expect(computeVolumeTierRebate(tiers, 40, 0, "marginal").rebateEarned).toBe(0)
    expect(computeVolumeTierRebate(tiers, 62, 0, "cumulative").rebateEarned).toBe(62 * 800)
  })

  it("pays the same when the baseline is entered as a growth baseline instead of a tier threshold", () => {
    const tiers = [perProcedure(0, 800)]
    const baseline = volumeGrowthBaseline({ volumeBaseline: 50, growthOnly: true })
    expect(
      computeVolumeTierRebate(tiers, 62, 0, "cumulative", { count: 62, spend: 0 }, baseline)
        .rebateEarned,
    ).toBeCloseTo(12 * 800, 6)
    expect(
      computeVolumeTierRebate(tiers, 45, 0, "cumulative", { count: 45, spend: 0 }, baseline)
        .rebateEarned,
    ).toBe(0)
  })

  it("scales the paid units with the share above the baseline when some units are carved out", () => {
    const tiers = [perProcedure(0, 800)]
    const { rebateEarned } = computeVolumeTierRebate(
      tiers,
      100,
      0,
      "cumulative",
      { count: 80, spend: 0 },
      50,
    )
    expect(rebateEarned).toBeCloseTo(40 * 800, 6)
  })
})

describe("CPT engine path and the shared tier math agree", () => {
  it.each([
    { count: 62, method: "MARGINAL" as const, thresholdMin: 50, baseline: 0 },
    { count: 50, method: "MARGINAL" as const, thresholdMin: 50, baseline: 0 },
    { count: 62, method: "CUMULATIVE" as const, thresholdMin: 0, baseline: 50 },
    { count: 45, method: "CUMULATIVE" as const, thresholdMin: 0, baseline: 50 },
    { count: 62, method: "CUMULATIVE" as const, thresholdMin: 0, baseline: 0 },
    { count: 62, method: "MARGINAL" as const, thresholdMin: 0, baseline: 0 },
  ])("$method, tier at $thresholdMin, baseline $baseline, $count procedures", (c) => {
    const shared = computeVolumeTierRebate(
      [perProcedure(c.thresholdMin, 800)],
      c.count,
      0,
      c.method === "MARGINAL" ? "marginal" : "cumulative",
      { count: c.count, spend: 0 },
      c.baseline,
    ).rebateEarned
    expect(cptEngine(c)).toBeCloseTo(shared, 6)
  })
})

describe("rebate method validation", () => {
  const base = {
    contractId: "c-1",
    termName: "MAKO per procedure",
    effectiveStart: "2025-01-27",
    effectiveEnd: "2027-12-31",
    tiers: [],
  }

  it("accepts marginal on tiered rebate terms and rejects it elsewhere", () => {
    for (const termType of ["volume_rebate", "spend_rebate", "rebate_per_use", "po_rebate"]) {
      expect(supportsRebateMethodChoice(termType)).toBe(true)
      expect(
        createTermSchemaWithTierCheck.safeParse({ ...base, termType, rebateMethod: "marginal" })
          .success,
      ).toBe(true)
    }
    for (const termType of ["carve_out", "locked_pricing", "market_share", "fixed_fee"]) {
      expect(supportsRebateMethodChoice(termType)).toBe(false)
      const res = termFormSchemaWithTierCheck.safeParse({
        ...base,
        termType,
        rebateMethod: "marginal",
        scopedCategoryIds: ["cat-1"],
      })
      expect(res.success).toBe(false)
      expect(JSON.stringify(res.error?.issues)).toContain("Marginal applies only")
      expect(
        termFormSchemaWithTierCheck.safeParse({ ...base, termType, rebateMethod: "cumulative" })
          .success,
      ).toBe(true)
    }
  })

  it("rejects an unknown method", () => {
    expect(
      createTermSchemaWithTierCheck.safeParse({ ...base, rebateMethod: "stepped" }).success,
    ).toBe(false)
  })
})
