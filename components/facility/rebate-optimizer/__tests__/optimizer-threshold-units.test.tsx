import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { ContractsTierProgress } from "@/components/facility/rebate-optimizer/contracts-tier-progress"
import { OpportunitiesRecommendations } from "@/components/facility/rebate-optimizer/opportunities-recommendations"
import { RebateOptimizerHero } from "@/components/facility/rebate-optimizer/optimizer-hero"
import { TierProgressCard } from "@/components/contracts/contract-terms-display"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"
import type { ContractTerm, ContractTier } from "@/lib/generated/prisma/client"
import { NON_PERCENT_THRESHOLD_NOTE } from "@/lib/rebate-optimizer/threshold-opportunities"

function opportunity(overrides: Partial<RebateOpportunity>): RebateOpportunity {
  return {
    contractId: "c-1",
    contractName: "Stryker Tie-In: Joint + Capital",
    vendorName: "Stryker",
    termId: "t-1",
    currentTier: 1,
    nextTier: 2,
    currentSpend: 999,
    thresholdUnit: "percent",
    thresholdMetricName: "compliance",
    currentMetricValue: 2,
    thresholdNote: NON_PERCENT_THRESHOLD_NOTE,
    nextTierThreshold: 1_500_000,
    spendGap: 1_499_998,
    projectedAdditionalRebate: 7_500,
    currentRebate: 10_000,
    percentToNextTier: 0,
    currentRebatePercent: 0,
    nextRebatePercent: 0,
    currentTierFixedAmount: 10_000,
    nextTierFixedAmount: 17_500,
    topTierRebatePercent: 0,
    topTierThreshold: 1_500_000,
    contractProjected: 10_000,
    whatIf: null,
    dip: null,
    ...overrides,
  }
}

describe("optimizer gap on a compliance term with dollar-looking thresholds", () => {
  const opp = opportunity({})

  it("shows the note instead of a dollar gap on the Contracts tab", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress contracts={[opp]} onOpenCalculator={() => {}} />,
    )
    expect(html).not.toContain("1,499,998")
    expect(html).not.toContain("$999")
    expect(html).toContain("Current compliance")
    expect(html).toContain("2%")
    expect(html).toContain("not percentages")
  })

  it("shows the note in the ranked list and the hero", () => {
    const list = renderToStaticMarkup(
      <OpportunitiesRecommendations opportunities={[opp]} onOpenCalculator={() => {}} />,
    )
    expect(list).not.toContain("1,499,998")
    expect(list).not.toContain("Increase spend by")
    expect(list).toContain("not percentages")
    const hero = renderToStaticMarkup(
      <RebateOptimizerHero
        stats={{ totalProjected: 10_000, totalPotential: 7_500, highUrgency: 0, contractCount: 1 }}
        bestOpportunity={opp}
      />,
    )
    expect(hero).not.toContain("1,499,998")
    expect(hero).not.toContain("ROI")
  })
})

describe("optimizer gap on a compliance term with percent thresholds", () => {
  const opp = opportunity({
    currentMetricValue: 92,
    thresholdNote: null,
    nextTierThreshold: 95,
    spendGap: 3,
    percentToNextTier: 96.8,
  })

  it("prints the gap in points, not dollars", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress contracts={[opp]} onOpenCalculator={() => {}} />,
    )
    expect(html).toContain("3 pts more to unlock")
    expect(html).toContain("Next tier: 95%")
    expect(html).not.toContain("$3 more")
    const list = renderToStaticMarkup(
      <OpportunitiesRecommendations opportunities={[opp]} onOpenCalculator={() => {}} />,
    )
    expect(list).toContain("Raise compliance by")
    expect(list).toContain("3 pts")
  })
})

describe("optimizer at the top tier", () => {
  it("says Top tier reached instead of Tier 3 → 3 and a $0 next tier", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress
        contracts={[
          opportunity({
            contractName: "Smith & Nephew Sports Medicine",
            currentTier: 3,
            nextTier: 3,
            thresholdNote: null,
            currentMetricValue: 40,
            nextTierThreshold: 0,
            spendGap: 0,
            projectedAdditionalRebate: 0,
            currentTierFixedAmount: 25_000,
            nextTierFixedAmount: 25_000,
          }),
        ]}
        onOpenCalculator={() => {}}
      />,
    )
    expect(html).toContain("Top tier reached")
    expect(html).toContain("Tier 3 · top tier")
    expect(html).not.toContain("3 → 3")
    expect(html).not.toContain("Next tier:")
  })
})

function term(
  termType: ContractTerm["termType"],
  tiers: Array<{ tierNumber: number; spendMin: number; fixed: number }>,
): ContractTerm & { tiers: ContractTier[] } {
  return {
    id: "t-1",
    termName: "Joint Implant Commitment",
    termType,
    rebateMethod: "cumulative",
    tiers: tiers.map((t) => ({
      id: `tier-${t.tierNumber}`,
      tierNumber: t.tierNumber,
      tierName: null,
      spendMin: t.spendMin,
      spendMax: null,
      rebateType: "fixed_rebate",
      rebateValue: t.fixed,
    })),
  } as unknown as ContractTerm & { tiers: ContractTier[] }
}

describe("Terms tab tier progress on a compliance term", () => {
  it("shows the note instead of a dollar gap when thresholds are not percentages", () => {
    const html = renderToStaticMarkup(
      <TierProgressCard
        term={term("compliance_rebate", [
          { tierNumber: 1, spendMin: 0, fixed: 10_000 },
          { tierNumber: 2, spendMin: 1_500_000, fixed: 17_500 },
        ])}
        currentSpend={999}
        complianceRate={2}
      />,
    )
    expect(html).not.toContain("1,499,998")
    expect(html).toContain("not percentages")
  })

  it("prints the gap in points when thresholds are percentages", () => {
    const html = renderToStaticMarkup(
      <TierProgressCard
        term={term("compliance_rebate", [
          { tierNumber: 1, spendMin: 80, fixed: 10_000 },
          { tierNumber: 2, spendMin: 95, fixed: 17_500 },
        ])}
        currentSpend={999}
        complianceRate={92}
      />,
    )
    expect(html).toContain("3 pts to Tier 2")
    expect(html).not.toContain("$3 to")
  })

  it("keeps the dollar gap on a spend term", () => {
    const html = renderToStaticMarkup(
      <TierProgressCard
        term={term("spend_rebate", [
          { tierNumber: 1, spendMin: 0, fixed: 1_000 },
          { tierNumber: 2, spendMin: 50_000, fixed: 5_000 },
        ])}
        currentSpend={40_000}
      />,
    )
    expect(html).toContain("$10,000 to Tier 2")
  })
})
