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
  totalRebatesEarnedLifetime: 1_776_321.66,
  totalRebatesCollectedOnEarnedLifetime: 866_268.67,
  rebateCollectionRateLifetime: 0.4877,
  pendingAlerts: 0,
}

function rebateCard(html: string): string {
  return html.slice(html.indexOf("Rebates"), html.indexOf("Pending Alerts"))
}

describe("DashboardHero rebates (lifetime, Charles R5.37)", () => {
  it("shows lifetime earned as the headline with the lifetime collected and rate", () => {
    const html = renderToStaticMarkup(<DashboardHero {...props} />)
    expect(rebateCard(html)).toContain("$1,776,322")
    expect(html).toContain("$866,269 Collected · 49% collection rate")
    expect(html).not.toContain("YTD ·")
    expect(html).not.toContain("this year")
  })

  it("never renders more than 100%", () => {
    const html = renderToStaticMarkup(
      <DashboardHero {...props} rebateCollectionRateLifetime={9.22} />,
    )
    expect(html).toContain("100% collection rate")
    expect(html).not.toContain("922%")
  })

  it("colours the card positive at an 80% collection rate and negative below it", () => {
    const low = rebateCard(
      renderToStaticMarkup(<DashboardHero {...props} rebateCollectionRateLifetime={0.29} />),
    )
    const high = rebateCard(
      renderToStaticMarkup(<DashboardHero {...props} rebateCollectionRateLifetime={0.8} />),
    )
    expect(low).toContain("text-red-")
    expect(high).toContain("text-emerald-")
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
    expect(src).not.toMatch(/Collected\w*\s*\/\s*\w*Earned/)
    expect(src).not.toContain("percent(totalRebatesCollected")
  })

  it("is fed the canonical lifetime figures by the dashboard client", () => {
    const src = readFileSync(join(__dirname, "..", "dashboard-client.tsx"), "utf8")
    expect(src).toContain("totalRebatesEarnedLifetime={kpi.totalRebatesEarnedLifetime}")
    expect(src).toContain(
      "totalRebatesCollectedOnEarnedLifetime={kpi.totalRebatesCollectedOnEarnedLifetime}",
    )
    expect(src).toContain("rebateCollectionRateLifetime={kpi.rebateCollectionRateLifetime}")
  })
})
