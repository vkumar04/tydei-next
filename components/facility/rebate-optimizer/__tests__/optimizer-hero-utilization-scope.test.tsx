import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { RebateUtilizationSummary } from "@/components/facility/rebate-optimizer/rebate-utilization-summary"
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

  it("feeds the hero and the card from the same vendor-filtered list", () => {
    const src = readFileSync(join(__dirname, "..", "optimizer-client.tsx"), "utf8")
    expect(src).toContain("optimizerContractProjectionTotal(filtered)")
    expect(src).not.toContain("optimizerContractProjectionTotal(opportunities)")
    expect(src).toContain("contractCount: filtered.length")
    expect(src).toMatch(/<RebateUtilizationSummary\s+opportunities=\{filtered\}/)
  })
})
