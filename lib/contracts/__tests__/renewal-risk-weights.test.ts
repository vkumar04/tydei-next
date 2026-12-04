import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import { calculateRenewalRisk } from "@/lib/contracts/renewal-risk"
import { renewalRiskWeightsNote } from "@/lib/contracts/renewal-risk-display"

describe("renewal risk card copy (s1-renewal-risk)", () => {
  it("lists every input at its own weight when all are present", () => {
    const r = calculateRenewalRisk({
      daysRemaining: 400,
      compliancePct: 90,
      avgPriceVariancePct: 2,
      rebateUtilizationPct: 50,
      openIssues: 1,
    })
    expect(r.inputs.map((i) => i.key)).toEqual([
      "daysToExpiration",
      "compliance",
      "priceVariance",
      "rebateUtilization",
      "issues",
    ])
    expect(r.inputs.reduce((s, i) => s + i.weight, 0)).toBeCloseTo(1, 10)
    expect(renewalRiskWeightsNote(r.inputs)).toBe(
      "Weighted composite of the inputs available — days to expiration 23.5% · compliance 29.4% · price variance 23.5% · rebate utilization 11.8% · open issues 11.8%.",
    )
  })

  it("leaves out missing inputs and prints the renormalized weights", () => {
    const r = calculateRenewalRisk({
      daysRemaining: 400,
      avgPriceVariancePct: 0,
      openIssues: 0,
    })
    expect(r.inputs.map((i) => i.key)).toEqual(["daysToExpiration", "priceVariance", "issues"])
    expect(r.inputs.reduce((s, i) => s + i.weight, 0)).toBeCloseTo(1, 10)
    const note = renewalRiskWeightsNote(r.inputs)
    expect(note).toBe(
      "Weighted composite of the inputs available — days to expiration 40% · price variance 40% · open issues 20%.",
    )
    expect(note).not.toContain("compliance")
    expect(note).not.toContain("utilization")
  })

  it("keeps the score and level unchanged", () => {
    const r = calculateRenewalRisk({
      daysRemaining: 20,
      compliancePct: 40,
      avgPriceVariancePct: 3,
      rebateUtilizationPct: 70,
      openIssues: 2,
    })
    const expected = (100 * 0.2 + 60 * 0.25 + 30 * 0.2 + 30 * 0.1 + 20 * 0.1) / 0.85
    expect(r.riskScore).toBeCloseTo(expected, 10)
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
