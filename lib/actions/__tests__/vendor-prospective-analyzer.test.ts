import { describe, expect, it } from "vitest"
import {
  analyzeVendorProspective,
  type VendorProspectiveInput,
} from "@/lib/prospective-analysis/vendor-prospective-analyzer"

function baseInput(
  overrides?: Partial<VendorProspectiveInput>,
): VendorProspectiveInput {
  return {
    facilityId: "fac1",
    facilityName: "Lighthouse Surgical Center",
    facilityType: "ASC",
    contractVariant: "USAGE_SPEND",
    pricingScenarios: [
      {
        scenarioName: "Floor",
        unitPrice: 100,
        estimatedAnnualVolume: 1000,
        rebatePercent: 5,
      },
      {
        scenarioName: "Target",
        unitPrice: 120,
        estimatedAnnualVolume: 1000,
        rebatePercent: 3,
      },
      {
        scenarioName: "Ceiling",
        unitPrice: 140,
        estimatedAnnualVolume: 1000,
        rebatePercent: 0,
      },
    ],
    benchmarks: [
      {
        vendorItemNo: "ABC123",
        internalUnitCost: 60,
        internalListPrice: 150,
      },
    ],
    facilityEstimatedAnnualSpend: 500_000,
    facilityCurrentVendorShare: 0.2,
    targetVendorShare: 0.5,
    targetGrossMarginPercent: 0.4,
    minimumAcceptableGrossMarginPercent: 0.25,
    ...overrides,
  }
}

describe("analyzeVendorProspective", () => {
  it("happy path: picks the highest-margin scenario above the floor", () => {
    const result = analyzeVendorProspective(baseInput())
    expect(result.scenarioResults).toHaveLength(3)
    expect(result.recommendedScenario).not.toBeNull()
    expect(result.recommendedScenario?.scenarioName).toBe("Ceiling")
    for (const s of result.scenarioResults) {
      expect(s.meetsFloorMargin).toBe(true)
    }
    expect(result.revenueAtRisk).toBe(100_000)
    expect(result.penetrationAnalysis.incrementalRevenueOpportunity).toBe(
      150_000,
    )
    expect(result.tierOptimization.recommendation).toContain("No tiered")
  })

  it("top-level internalUnitCost wins over benchmarks and suppresses the fallback warning", () => {
    const result = analyzeVendorProspective(
      baseInput({
        benchmarks: [{ vendorItemNo: "X", nationalAvgPrice: 130 }],
        internalUnitCost: 60,
      }),
    )
    expect(
      result.warnings.some((w) =>
        w.toLowerCase().includes("no internal unit cost"),
      ),
    ).toBe(false)
    const floor = result.scenarioResults.find((s) => s.scenarioName === "Floor")
    expect(floor?.estimatedCOGS).toBe(60_000)
  })

  it("warns and falls back to 55% gross margin when no internal unit cost is provided", () => {
    const result = analyzeVendorProspective(
      baseInput({ benchmarks: [{ vendorItemNo: "X", nationalAvgPrice: 130 }] }),
    )
    expect(
      result.warnings.some((w) =>
        w.toLowerCase().includes("no internal unit cost"),
      ),
    ).toBe(true)
    const floor = result.scenarioResults.find((s) => s.scenarioName === "Floor")
    expect(floor?.estimatedCOGS).toBe(45_000)
  })

  it("emits a warning when no scenario meets the floor", () => {
    const result = analyzeVendorProspective(
      baseInput({
        benchmarks: [{ vendorItemNo: "X", internalUnitCost: 200 }],
        minimumAcceptableGrossMarginPercent: 0.25,
      }),
    )
    expect(result.recommendedScenario).toBeNull()
    expect(
      result.warnings.some((w) =>
        w.toLowerCase().includes("no scenario meets"),
      ),
    ).toBe(true)
  })

  it("uses facilityCurrentVendorRevenue directly for revenue-at-risk and penetration (audit H3)", () => {
    const result = analyzeVendorProspective(
      baseInput({
        facilityEstimatedAnnualSpend: 450_000,
        facilityCurrentVendorRevenue: 90_000,
        facilityCurrentVendorShare: 0.2,
        targetVendorShare: 0.5,
      }),
    )
    expect(result.revenueAtRisk).toBe(90_000)
    expect(result.penetrationAnalysis.currentAnnualRevenue).toBe(90_000)
    expect(result.penetrationAnalysis.targetAnnualRevenue).toBe(225_000)
    expect(result.penetrationAnalysis.incrementalRevenueOpportunity).toBe(
      135_000,
    )
  })

  it("falls back to spend × share when no explicit vendor revenue is supplied", () => {
    const result = analyzeVendorProspective(baseInput())
    expect(result.revenueAtRisk).toBe(100_000)
    expect(result.penetrationAnalysis.currentAnnualRevenue).toBe(100_000)
  })

  it("keeps a vendor-revenue-only input coherent when no share is known", () => {
    const result = analyzeVendorProspective(
      baseInput({
        facilityEstimatedAnnualSpend: 90_000,
        facilityCurrentVendorRevenue: 90_000,
        facilityCurrentVendorShare: undefined,
        targetVendorShare: undefined,
      }),
    )
    expect(result.revenueAtRisk).toBe(90_000)
    expect(
      result.penetrationAnalysis.incrementalRevenueOpportunity,
    ).toBe(0)
  })

  it("does NOT fall back to nationalAvgPrice for the benchmark list discount (audit M8)", () => {
    const result = analyzeVendorProspective(
      baseInput({
        benchmarks: [
          { vendorItemNo: "RANDOM-1", nationalAvgPrice: 999 },
        ],
      }),
    )
    for (const s of result.scenarioResults) {
      expect(s.discountFromBenchmarkList).toBeNull()
    }
  })

  it("still computes discountFromBenchmarkList from a real internal list price", () => {
    const result = analyzeVendorProspective(baseInput())
    const floor = result.scenarioResults.find(
      (s) => s.scenarioName === "Floor",
    )!
    expect(floor.discountFromBenchmarkList).toBeCloseTo(1 / 3, 5)
  })

  it("computes capital payback when variant is CAPITAL_TIE_IN", () => {
    const result = analyzeVendorProspective(
      baseInput({
        contractVariant: "CAPITAL_TIE_IN",
        capitalDetails: {
          equipmentCost: 200_000,
          annualMaintenanceCost: 5_000,
          termMonths: 60,
          interestRate: 0.05,
          discountRate: 0.1,
        },
      }),
    )
    expect(result.capitalAnalysis).not.toBeNull()
    expect(result.capitalAnalysis!.equipmentCost).toBe(200_000)
    expect(result.capitalAnalysis!.paybackYears).toBeGreaterThan(0)
    expect(
      result.capitalAnalysis!.facilityBreakEvenPaymentPerPeriod,
    ).toBeGreaterThan(0)
  })
})
