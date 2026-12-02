import { describe, it, expect } from "vitest"
import { dealScoreSchema, extractedContractSchema } from "@/lib/ai/schemas"

describe("dealScoreSchema — Anthropic compatibility", () => {
  it("has no min/max constraints on numeric fields", () => {
    const json = JSON.stringify(dealScoreSchema._def, (_, v) =>
      typeof v === "bigint" ? String(v) : v,
    )
    expect(json).not.toMatch(/"kind":"min"/)
    expect(json).not.toMatch(/"kind":"max"/)
    expect(json).not.toMatch(/"minValue":\s*\d/)
    expect(json).not.toMatch(/"maxValue":\s*\d/)
  })
})

function countUnionLeaves(def: unknown): number {
  const seen = new Set<unknown>()
  let count = 0
  function walk(node: unknown) {
    if (!node || typeof node !== "object" || seen.has(node)) return
    seen.add(node)
    const obj = node as Record<string, unknown>
    if (
      obj.typeName === "ZodOptional" ||
      obj.typeName === "ZodNullable" ||
      obj.typeName === "ZodUnion"
    ) {
      count += 1
    }
    for (const v of Object.values(obj)) walk(v)
  }
  walk(def)
  return count
}

describe("extract schemas — Anthropic tool-input compatibility", () => {
  it("extractedContractSchema has at most 18 union-typed leaves", () => {
    expect(countUnionLeaves(extractedContractSchema._def)).toBeLessThanOrEqual(18)
  })
})

describe("extractedContractSchema — variable pay periods", () => {
  const baseContract = {
    contractName: "Acme Spine Rebate Agreement",
    vendorName: "Acme",
    contractType: "usage" as const,
    effectiveDate: "2026-01-01",
    expirationDate: "2026-12-31",
    terms: [
      {
        termName: "Spend Rebate",
        termType: "spend_rebate",
        tiers: [
          {
            tierNumber: 1,
            spendMin: 0,
            rebateType: "percent_of_spend",
            rebateValue: 3,
          },
        ],
      },
    ],
  }

  it("round-trips hasVariablePayPeriods + payPeriodDetail on a term", () => {
    const input = {
      ...baseContract,
      terms: [
        {
          ...baseContract.terms[0],
          paymentTiming: "quarterly" as const,
          hasVariablePayPeriods: true,
          payPeriodDetail: "Paid 60 days after quarter-end",
        },
      ],
    }
    const parsed = extractedContractSchema.parse(input)
    expect(parsed.terms[0]!.hasVariablePayPeriods).toBe(true)
    expect(parsed.terms[0]!.payPeriodDetail).toBe(
      "Paid 60 days after quarter-end",
    )
  })

  it("parses an older-shape term WITHOUT the new fields (backward compat)", () => {
    const parsed = extractedContractSchema.parse(baseContract)
    expect(parsed.terms[0]!.hasVariablePayPeriods).toBeUndefined()
    expect(parsed.terms[0]!.payPeriodDetail).toBeUndefined()
  })

  it("round-trips the contract-level rebatePayPeriod", () => {
    const parsed = extractedContractSchema.parse({
      ...baseContract,
      rebatePayPeriod: "semi_annual",
    })
    expect(parsed.rebatePayPeriod).toBe("semi_annual")
  })

  it("tolerates a null or omitted rebatePayPeriod", () => {
    expect(
      extractedContractSchema.parse({ ...baseContract, rebatePayPeriod: null })
        .rebatePayPeriod,
    ).toBeNull()
    expect(extractedContractSchema.parse(baseContract).rebatePayPeriod).toBeUndefined()
  })
})

describe("mergeExtractedContracts — variable pay periods survive merge", () => {
  it("keeps hasVariablePayPeriods/payPeriodDetail from whichever chunk set them", async () => {
    const { mergeExtractedContracts } = await import(
      "@/lib/ai/contract-extract-merger"
    )
    const chunk1 = {
      contractName: "Acme Spine Rebate Agreement",
      vendorName: "Acme",
      contractType: "usage" as const,
      effectiveDate: "2026-01-01",
      expirationDate: "2026-12-31",
      terms: [
        {
          termName: "Spend Rebate",
          termType: "spend_rebate",
          tiers: [{ tierNumber: 1, spendMin: 0, rebateValue: 3 }],
        },
      ],
    }
    const chunk2 = {
      ...chunk1,
      terms: [
        {
          termName: "Spend Rebate",
          termType: "spend_rebate",
          paymentTiming: "quarterly" as const,
          hasVariablePayPeriods: true,
          payPeriodDetail: "Paid 60 days after quarter-end",
          tiers: [
            { tierNumber: 1, spendMin: 0, rebateValue: 3 },
            { tierNumber: 2, spendMin: 100000, rebateValue: 5 },
          ],
        },
      ],
    }
    const merged = mergeExtractedContracts([chunk1, chunk2])
    expect(merged.terms).toHaveLength(1)
    expect(merged.terms[0]!.hasVariablePayPeriods).toBe(true)
    expect(merged.terms[0]!.payPeriodDetail).toBe(
      "Paid 60 days after quarter-end",
    )
  })
})
