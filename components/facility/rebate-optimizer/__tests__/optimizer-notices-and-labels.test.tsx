import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { ProjectionFailuresNotice } from "@/components/facility/rebate-optimizer/projection-failures-notice"
import { ContractsTierProgress } from "@/components/facility/rebate-optimizer/contracts-tier-progress"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"
import { optimizerHeroStats } from "@/lib/rebate-optimizer/hero-stats"
import type { DroppedContract } from "@/lib/actions/rebate-optimizer-engine"

const dropped: DroppedContract[] = [
  { contractId: "c-a", contractName: "Alpha", vendorName: "V", reason: "PROJECTION_FAILED" },
  { contractId: "c-b", contractName: "Bravo", vendorName: "V", reason: "TIER_AT_MAX" },
  { contractId: "c-c", contractName: "Charlie", vendorName: "V", reason: "PROJECTION_FAILED" },
]

describe("ProjectionFailuresNotice", () => {
  it("names the contracts whose projection failed", () => {
    const html = renderToStaticMarkup(<ProjectionFailuresNotice droppedContracts={dropped} />)
    expect(html).toContain("Could not project 2 contracts — try again or check the contracts.")
    expect(html).toContain("Alpha, Charlie")
    expect(html).not.toContain("Bravo")
  })

  it("uses the singular for one failure", () => {
    const html = renderToStaticMarkup(<ProjectionFailuresNotice droppedContracts={[dropped[0]!]} />)
    expect(html).toContain("Could not project 1 contract — try again or check the contract.")
  })

  it("renders nothing when no projection failed", () => {
    expect(renderToStaticMarkup(<ProjectionFailuresNotice droppedContracts={[dropped[1]!]} />)).toBe("")
    expect(renderToStaticMarkup(<ProjectionFailuresNotice droppedContracts={undefined} />)).toBe("")
  })

  it("is rendered by the optimizer from the engine drop list", () => {
    const src = readFileSync(join(__dirname, "..", "optimizer-client.tsx"), "utf8")
    expect(src).toContain("<ProjectionFailuresNotice droppedContracts={engineData?.droppedContracts} />")
  })
})

function opportunity(overrides: Partial<RebateOpportunity>): RebateOpportunity {
  return {
    contractId: "c-1",
    contractName: "Fixed Ladder",
    vendorName: "Vendor",
    termId: "t-1",
    currentTier: 1,
    nextTier: 2,
    currentSpend: 40_000,
    thresholdUnit: "dollars",
    thresholdMetricName: "spend",
    currentMetricValue: 40_000,
    thresholdNote: null,
    nextTierThreshold: 50_000,
    spendGap: 10_000,
    projectedAdditionalRebate: 4_000,
    currentRebate: 1_000,
    percentToNextTier: 80,
    currentRebatePercent: 0,
    nextRebatePercent: 0,
    currentTierFixedAmount: 1_000,
    nextTierFixedAmount: 5_000,
    topTierRebatePercent: 0,
    topTierThreshold: 50_000,
    contractProjected: 1_000,
    whatIf: null,
    dip: null,
    ...overrides,
  }
}

describe("ContractsTierProgress rate labels", () => {
  it("labels fixed tiers with their flat amount, not 0% or the tier number", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress contracts={[opportunity({})]} onOpenCalculator={() => {}} />,
    )
    expect(html).toContain("$1,000 flat")
    expect(html).toContain("$5,000 flat")
    expect(html).not.toContain(">0%<")
    expect(html).not.toContain("(2%)")
    expect(html).not.toContain("2% rebate")
  })

  it("labels percent tiers with their rate", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress
        contracts={[
          opportunity({
            currentRebatePercent: 2,
            nextRebatePercent: 3.5,
            currentTierFixedAmount: null,
            nextTierFixedAmount: null,
          }),
        ]}
        onOpenCalculator={() => {}}
      />,
    )
    expect(html).toContain("2%")
    expect(html).toContain("3.5%")
  })
})

describe("ContractsTierProgress step with no payable rebate", () => {
  const carved = opportunity({
    contractName: "Smith & Nephew Rebate Agreement",
    currentSpend: 233_851.02,
    nextTierThreshold: 1_500_000,
    spendGap: 1_266_148.98,
    projectedAdditionalRebate: 0,
    currentRebate: 0,
    percentToNextTier: 15.59,
    currentRebatePercent: 10,
    nextRebatePercent: 15,
    currentTierFixedAmount: null,
    nextTierFixedAmount: null,
    whatIf: {
      tiers: [
        { tierNumber: 1, spendMin: 0, rebateValue: 10, fixedRebateAmount: null },
        { tierNumber: 2, spendMin: 1_500_000, rebateValue: 15, fixedRebateAmount: null },
      ],
      method: "cumulative",
      share: 0,
    },
  })

  it("does not pitch a $0 step as an unlockable rebate", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress contracts={[carved]} onOpenCalculator={() => {}} />,
    )
    expect(html).not.toContain("more to unlock")
    expect(html).not.toContain("Potential additional rebate")
    expect(html).not.toContain("Long Term")
    expect(html).toContain("no additional rebate projected")
    expect(html).toContain("carve-out")
  })

  it("still pitches a step that pays", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress
        contracts={[opportunity({ currentTierFixedAmount: null, nextTierFixedAmount: null })]}
        onOpenCalculator={() => {}}
      />,
    )
    expect(html).toContain("more to unlock")
    expect(html).toContain("Potential additional rebate")
    expect(html).not.toContain("no additional rebate projected")
  })

  it("shows neither box at the top tier", () => {
    const html = renderToStaticMarkup(
      <ContractsTierProgress
        contracts={[opportunity({ spendGap: 0, projectedAdditionalRebate: 0, percentToNextTier: 100 })]}
        onOpenCalculator={() => {}}
      />,
    )
    expect(html).not.toContain("more to unlock")
    expect(html).not.toContain("no additional rebate projected")
  })

  it("counts quick wins only among payable steps", () => {
    const payable = opportunity({ currentTierFixedAmount: null, nextTierFixedAmount: null })
    expect(optimizerHeroStats([payable, carved]).highUrgency).toBe(1)
    expect(optimizerHeroStats([{ ...carved, percentToNextTier: 90 }]).highUrgency).toBe(0)
  })
})

