import { describe, expect, it } from "vitest"
import {
  openPeriodTierStep,
  payableRebateAtSpend,
  pickPayableTierTarget,
} from "@/lib/contracts/open-period-payable"
import { buildRebateOpportunities } from "@/lib/rebate-optimizer/engine"
import type { TierLike } from "@/lib/rebates/calculate"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const percentTiers: TierLike[] = [
  { tierNumber: 1, spendMin: 0, rebateValue: 10 },
  { tierNumber: 2, spendMin: 150_000, rebateValue: 15 },
]

function optimizerResult(spend: number, share: number, fixedTop = false) {
  return buildRebateOpportunities(
    [
      {
        contractId: "c",
        contractName: "c",
        vendorId: "v",
        vendorName: "v",
        endDate: null,
        terms: [
          {
            termId: "t",
            kind: "SPEND_REBATE",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            paidShare: share,
            tiers: [
              { tierNumber: 1, tierName: null, thresholdMin: 0, thresholdMax: null, rebateValue: 10 },
              {
                tierNumber: 2,
                tierName: null,
                thresholdMin: 150_000,
                thresholdMax: null,
                rebateValue: fixedTop ? 0 : 15,
                fixedRebateAmount: fixedTop ? 30_000 : null,
              },
              { tierNumber: 3, tierName: null, thresholdMin: 400_000, thresholdMax: null, rebateValue: 20 },
            ],
          },
        ],
      },
    ],
    new Map([["contract:c", spend]]),
    { now: new Date("2026-12-01T00:00:00Z") },
  )
}

function optimizerCurrentRebate(spend: number, share: number, fixedTop = false) {
  return optimizerResult(spend, share, fixedTop).opportunities[0]!
}

describe("open-period payable rules", () => {
  it("spend only: pays the tier on matched spend", () => {
    const r = payableRebateAtSpend({ tierSpend: 100_000, tiers: percentTiers, method: "cumulative", share: 1 })
    expect(r.payable).toBeCloseTo(10_000, 6)
    expect(r.tierAchieved).toBe(1)
    expect(optimizerCurrentRebate(100_000, 1).currentRebate).toBeCloseTo(r.payable, 6)
  })

  it("partial carve: qualifies on all matched spend and pays on the non-carved share", () => {
    const r = payableRebateAtSpend({ tierSpend: 160_000, tiers: percentTiers, method: "cumulative", share: 0.625 })
    expect(r.tierAchieved).toBe(2)
    expect(r.payable).toBeCloseTo(15_000, 6)
    expect(optimizerCurrentRebate(160_000, 0.625).currentRebate).toBeCloseTo(15_000, 6)
  })

  it("carve-out: every SKU carved pays nothing on a percent tier", () => {
    const r = payableRebateAtSpend({ tierSpend: 80_000, tiers: percentTiers, method: "cumulative", share: 0 })
    expect(r.payable).toBe(0)
    const optimizer = optimizerResult(80_000, 0)
    expect(optimizer.opportunities).toHaveLength(0)
    expect(optimizer.droppedContracts.map((d) => d.reason)).toEqual(["NO_ADDITIONAL_REBATE"])
  })

  it("fixed tiers pay in full whatever the carved share", () => {
    const fixed: TierLike[] = [
      { tierNumber: 1, spendMin: 0, rebateValue: 10 },
      { tierNumber: 2, spendMin: 150_000, rebateValue: 0, fixedRebateAmount: 30_000 },
    ]
    const r = payableRebateAtSpend({ tierSpend: 200_000, tiers: fixed, method: "cumulative", share: 0.25 })
    expect(r.payable).toBe(30_000)
    expect(optimizerCurrentRebate(200_000, 0.5, true).currentRebate).toBe(30_000)
    expect(optimizerResult(200_000, 0.25, true).droppedContracts.map((d) => d.reason)).toEqual([
      "NO_ADDITIONAL_REBATE",
    ])
  })

  it("the next-tier step scales the uplift by the paid share", () => {
    const step = openPeriodTierStep({ tierSpend: 100_000, share: 0.5 }, percentTiers, "cumulative")
    expect(step.currentTier).toBe(1)
    expect(step.nextTier?.tierNumber).toBe(2)
    expect(step.spendGap).toBe(50_000)
    expect(step.currentPayable).toBeCloseTo(5_000, 6)
    expect(step.payableAtNext).toBeCloseTo(11_250, 6)
    expect(step.additional).toBeCloseTo(6_250, 6)
    const opp = optimizerCurrentRebate(100_000, 0.5)
    expect(opp.currentRebate).toBeCloseTo(step.currentPayable, 6)
    expect(opp.additionalRebate).toBeCloseTo(step.additional, 6)
  })
})

describe("projection surfaces read the canonical open-period helpers", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8")

  it.each([
    ["lib/rebate-optimizer/facility-opportunities.ts", "loadContractOpenPeriodProjection"],
    ["lib/rebate-optimizer/facility-opportunities.ts", "loadFacilityOptimizerProjections"],
    ["lib/actions/rebate-optimizer-engine.ts", "buildFacilityEngineOpportunities"],
    ["lib/rebate-optimizer/engine-opportunities.ts", "loadFacilityOptimizerProjections"],
    ["lib/contracts/rebate-forecast-data.ts", "buildAccrualTimelineForContract"],
    ["lib/actions/contracts/get-contract.ts", "loadContractOpenPeriodProjection"],
    ["components/facility/contracts/contract-terms-page-client.tsx", "termPaidShare={contract?.termPaidShare}"],
  ])("%s", (p, needle) => {
    expect(src(p)).toContain(needle)
  })

  it("no projection surface reads vendor-wide spend through the old spend map", () => {
    expect(src("lib/actions/rebate-optimizer.ts")).not.toContain("loadOptimizerSpendMap")
    expect(src("lib/actions/rebate-optimizer-engine.ts")).not.toContain("loadOptimizerSpendMap")
    expect(src("lib/actions/contracts/get-contract.ts")).not.toContain("termScopedSpendWhere")
  })
})

describe("pickPayableTierTarget", () => {
  const c = (tier: number, threshold: number, payable: number) => ({ tier, threshold, payable })

  it("targets the first candidate that pays more than today", () => {
    expect(pickPayableTierTarget([c(2, 100, 60), c(3, 200, 90)], 50)).toEqual({
      target: c(2, 100, 60),
      payableStep: true,
      dip: null,
    })
  })

  it("skips a flat tier without a warning", () => {
    expect(pickPayableTierTarget([c(2, 100, 50), c(3, 200, 90)], 50)).toEqual({
      target: c(3, 200, 90),
      payableStep: true,
      dip: null,
    })
  })

  it("skips tiers that pay less and reports the deepest one", () => {
    const picked = pickPayableTierTarget([c(2, 100, 40), c(3, 150, 20), c(4, 200, 90)], 50)
    expect(picked.target).toEqual(c(4, 200, 90))
    expect(picked.dip).toEqual({ ...c(3, 150, 20), bandEnd: 200, shortfall: 30 })
  })

  it("ends the dip's band at the next tier, not at the target, when later skipped tiers do not dip", () => {
    const picked = pickPayableTierTarget(
      [c(2, 100, 20), c(3, 150, 50), c(4, 200, 50), c(5, 300, 90)],
      50,
    )
    expect(picked.target).toEqual(c(5, 300, 90))
    expect(picked.dip).toEqual({ ...c(2, 100, 20), bandEnd: 150, shortfall: 30 })
  })

  it("falls back to the next tier, not payable, when nothing pays more", () => {
    expect(pickPayableTierTarget([c(2, 100, 50), c(3, 200, 50.004)], 50)).toEqual({
      target: c(2, 100, 50),
      payableStep: false,
      dip: null,
    })
    expect(pickPayableTierTarget([], 50)).toEqual({ target: null, payableStep: false, dip: null })
  })
})

describe("openPeriodTierStep targets the first later tier that pays more", () => {
  const fixed = (tierNumber: number, spendMin: number, amount: number) => ({
    tierNumber,
    spendMin,
    rebateValue: 0,
    fixedRebateAmount: amount,
  })

  it("looks past a flat next tier", () => {
    const step = openPeriodTierStep(
      { tierSpend: 50_000, share: 1 },
      [fixed(1, 0, 5_000), fixed(2, 100_000, 5_000), fixed(3, 200_000, 20_000)],
      "cumulative",
    )
    expect(step.nextTier?.tierNumber).toBe(3)
    expect(step.spendGap).toBe(150_000)
    expect(step.additional).toBeGreaterThan(0)
    expect(step.dip).toBeNull()
  })

  it("notes a tier that pays less on the way", () => {
    const pct = (tierNumber: number, spendMin: number, rebateValue: number) => ({
      tierNumber,
      spendMin,
      rebateValue,
      fixedRebateAmount: null,
    })
    const step = openPeriodTierStep(
      { tierSpend: 60_000, share: 1 },
      [pct(1, 0, 5), pct(2, 100_000, 2), pct(3, 200_000, 6)],
      "cumulative",
    )
    expect(step.nextTier?.tierNumber).toBe(3)
    expect(step.additional).toBeCloseTo(12_000 - 3_000, 6)
    expect(step.dip).toMatchObject({ tierNumber: 2, threshold: 100_000 })
    expect(step.dip!.shortfall).toBeCloseTo(1_000, 6)
  })
})
