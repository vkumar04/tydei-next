import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import {
  calculateRenewalRisk,
  lifetimeRebateUtilizationPct,
  RENEWAL_RISK_HIGH_AT,
  RENEWAL_RISK_MEDIUM_AT,
} from "@/lib/contracts/renewal-risk"
import { renewalRiskWeightsNote } from "@/lib/contracts/renewal-risk-display"

const base = {
  daysRemaining: 400,
  compliancePct: 90,
  avgPriceVariancePct: 2,
  avgResponseTimeHours: 8,
  rebateUtilizationPct: 50,
  openIssues: 1,
}

describe("renewal risk (s1-renewal-risk, v0 six-factor formula)", () => {
  it("lists all six inputs at their fixed v0 weights", () => {
    const r = calculateRenewalRisk(base)
    expect(r.inputs.map((i) => i.key)).toEqual([
      "daysToExpiration",
      "compliance",
      "priceVariance",
      "responsiveness",
      "rebateUtilization",
      "issues",
    ])
    expect(r.inputs.reduce((s, i) => s + i.weight, 0)).toBeCloseTo(1, 10)
    expect(renewalRiskWeightsNote(r.inputs)).toBe(
      "Weighted composite — days to expiration 20% · compliance 25% · price variance 20% · Vendor responsiveness 15% (fixed) · rebate utilization 10% · open issues 10%.",
    )
  })

  it("scores the weighted sum with no renormalization and the 30 / 60 cutoffs", () => {
    const r = calculateRenewalRisk({
      daysRemaining: 20,
      compliancePct: 40,
      avgPriceVariancePct: 3,
      avgResponseTimeHours: 8,
      rebateUtilizationPct: 70,
      openIssues: 2,
    })
    const expected = 100 * 0.2 + 60 * 0.25 + 30 * 0.2 + (8 / 24) * 100 * 0.15 + 30 * 0.1 + 20 * 0.1
    expect(r.riskScore).toBeCloseTo(expected, 10)
    expect(RENEWAL_RISK_MEDIUM_AT).toBe(30)
    expect(RENEWAL_RISK_HIGH_AT).toBe(60)
    expect(r.riskLevel).toBe("medium")
  })

  it("utilization is lifetime earned over annual value times the top percent-of-spend tier, 50 when unknown", () => {
    const contract = {
      annualValue: 1_000_000,
      terms: [
        {
          termType: "spend_rebate",
          tiers: [
            { tierNumber: 1, rebateType: "percent_of_spend", rebateValue: 0.02 },
            { tierNumber: 2, rebateType: "percent_of_spend", rebateValue: 0.04 },
          ],
        },
      ],
    } as unknown as Parameters<typeof lifetimeRebateUtilizationPct>[0]
    expect(lifetimeRebateUtilizationPct(contract, 10_000)).toBeCloseTo(25, 10)
    expect(lifetimeRebateUtilizationPct(contract, 100_000)).toBe(100)
    expect(
      lifetimeRebateUtilizationPct(
        { ...contract, annualValue: null } as unknown as Parameters<typeof lifetimeRebateUtilizationPct>[0],
        10_000,
      ),
    ).toBe(50)
    const fixed = {
      annualValue: 1_000_000,
      terms: [
        {
          termType: "spend_rebate",
          tiers: [{ tierNumber: 1, rebateType: "fixed_rebate", rebateValue: 30_000 }],
        },
      ],
    } as unknown as Parameters<typeof lifetimeRebateUtilizationPct>[0]
    expect(lifetimeRebateUtilizationPct(fixed, 10_000)).toBe(50)
  })

  it("the contract card prints the weights from the result, not a fixed list", () => {
    const src = readFileSync(
      join(process.cwd(), "components/contracts/contract-performance-card.tsx"),
      "utf8",
    )
    expect(src).toContain("renewalRiskWeightsNote(risk.inputs)")
    expect(src).not.toContain("compliance 25%")
  })
})
