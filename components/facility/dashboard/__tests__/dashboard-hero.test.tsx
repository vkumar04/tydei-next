import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import {
  DashboardHero,
  formatCollectionRate,
} from "@/components/facility/dashboard/dashboard-hero"

const props = {
  totalContracts: 4,
  activeContracts: 3,
  totalContractValue: 31_485_061.66,
  totalSpendYTD: 21_572_989.16,
  onContractSpendYTD: 2_345_219.9,
  totalRebatesEarnedYTD: 33_652.03,
  totalRebatesCollectedYTD: 310_421.51,
  rebateCollectionRateYTD: 0.6839,
  totalRebatesEarnedLifetime: 1_068_715.98,
  pendingAlerts: 0,
}

describe("DashboardHero collection rate", () => {
  it("shows the server collection rate, not cash received over earned", () => {
    const html = renderToStaticMarkup(<DashboardHero {...props} />)
    expect(html).toContain("68% of it collected")
    expect(html).not.toContain("922%")
    expect(html).toContain("$310,422 received YTD across all periods")
  })

  it("never renders more than 100%", () => {
    const html = renderToStaticMarkup(<DashboardHero {...props} rebateCollectionRateYTD={9.22} />)
    expect(html).toContain("100% of it collected")
  })

  it("formats the rate from a 0..1 fraction", () => {
    expect(formatCollectionRate(0)).toBe("0%")
    expect(formatCollectionRate(0.054)).toBe("5.4%")
    expect(formatCollectionRate(0.5)).toBe("50%")
    expect(formatCollectionRate(1)).toBe("100%")
    expect(formatCollectionRate(Number.NaN)).toBe("0%")
  })

  it("does not divide collected by earned in the component", () => {
    const src = readFileSync(join(__dirname, "..", "dashboard-hero.tsx"), "utf8")
    expect(src).not.toMatch(/totalRebatesCollectedYTD\s*\//)
    expect(src).not.toContain("percent(totalRebatesCollectedYTD")
  })

  it("is fed the canonical rate by the dashboard client", () => {
    const src = readFileSync(join(__dirname, "..", "dashboard-client.tsx"), "utf8")
    expect(src).toContain("rebateCollectionRateYTD={kpi.rebateCollectionRateYTD}")
  })
})
