import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { RebateUtilizationSummary } from "@/components/facility/rebate-optimizer/rebate-utilization-summary"
import { RebateOptimizerHero } from "@/components/facility/rebate-optimizer/optimizer-hero"
import {
  optimizerHeroStats,
  optimizerVendorScopeLabel,
} from "@/lib/rebate-optimizer/hero-stats"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"

function opportunity(overrides: Partial<RebateOpportunity>): RebateOpportunity {
  return {
    contractId: "c-1",
    contractName: "Market Share",
    vendorName: "Vendor",
    termId: "t-1",
    currentTier: 3,
    nextTier: 3,
    currentSpend: 40_000,
    thresholdUnit: "dollars",
    thresholdMetricName: "spend",
    currentMetricValue: 40_000,
    thresholdNote: null,
    nextTierThreshold: 0,
    spendGap: 0,
    projectedAdditionalRebate: 0,
    currentRebate: 25_000,
    percentToNextTier: 100,
    currentRebatePercent: 0,
    nextRebatePercent: 0,
    currentTierFixedAmount: 25_000,
    nextTierFixedAmount: null,
    topTierRebatePercent: 0,
    topTierThreshold: 0,
    contractProjected: 0,
    whatIf: null,
    dip: null,
    ...overrides,
  }
}

describe("optimizer hero and utilization card", () => {
  it("labels the card's per-term figure apart from the hero's Projected this period, and names its scope", () => {
    const html = renderToStaticMarkup(
      <RebateUtilizationSummary opportunities={[opportunity({})]} scopeLabel="Smith and Nephew" />,
    )
    expect(html).not.toContain("Projected this period")
    expect(html).not.toContain("Fleet-wide")
    expect(html).toContain("At current tiers")
    expect(html).toContain("market-share and compliance included")
    expect(html).toContain("Smith and Nephew")
    expect(html).toContain("$25,000")
  })

  it("renders the hero and the card from the same vendor-filtered list, and the hero names the vendor", () => {
    const all = [
      opportunity({ contractId: "c-sn", vendorName: "Smith and Nephew", contractProjected: 4_000, currentRebate: 4_000 }),
      opportunity({ contractId: "c-stk", vendorName: "Stryker", contractProjected: 9_000, currentRebate: 9_000 }),
    ]
    const vendorFilter = "Smith and Nephew"
    const filtered = all.filter((o) => o.vendorName === vendorFilter)
    const scope = optimizerVendorScopeLabel(vendorFilter)
    const hero = renderToStaticMarkup(
      <RebateOptimizerHero stats={optimizerHeroStats(filtered)} bestOpportunity={null} vendorScope={scope} />,
    )
    const card = renderToStaticMarkup(
      <RebateUtilizationSummary opportunities={filtered} scopeLabel={scope} />,
    )
    expect(hero).toContain("Smith and Nephew")
    expect(hero).toContain("$4,000")
    expect(hero).not.toContain("$13,000")
    expect(card).toContain("$4,000")
    expect(card).not.toContain("$13,000")
    expect(optimizerVendorScopeLabel("all")).toBe("All vendors")
  })

  it("is wired in the optimizer page through the filtered list", () => {
    const src = readFileSync(join(__dirname, "..", "optimizer-client.tsx"), "utf8")
    expect(src).toContain("optimizerHeroStats(filtered)")
    expect(src).toMatch(/<RebateUtilizationSummary\s+opportunities=\{filtered\}/)
  })
})
