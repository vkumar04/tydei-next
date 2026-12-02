
import { describe, it, expect } from "vitest"
import {
  generateRebateAlerts,
  type ContractForAlert,
  type RebateAlert,
} from "../alert-generator"

function baseContract(
  overrides: Partial<ContractForAlert> = {},
): ContractForAlert {
  return {
    id: "c-1",
    name: "Contract A",
    vendorName: "Vendor X",
    currentSpend: 500_000,
    currentTierName: "Tier 1",
    nextTierName: "Tier 2",
    nextTierThreshold: 1_000_000,
    additionalRebateIfReached: 10_000,
    daysElapsedInPeriod: 150,
    daysUntilPeriodEnd: 365,
    daysSinceData: 0,
    ...overrides,
  }
}

describe("generateRebateAlerts", () => {
  it("returns empty alerts for empty contracts", () => {
    expect(generateRebateAlerts([])).toEqual<RebateAlert[]>([])
  })

  it("emits no alerts for contracts already at the top tier", () => {
    const contract = baseContract({
      nextTierThreshold: null,
      nextTierName: null,
    })
    expect(generateRebateAlerts([contract])).toEqual<RebateAlert[]>([])
  })

  it("emits no alerts for contracts far from the next tier", () => {
    const contract = baseContract({
      currentSpend: 500_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 150,
      daysUntilPeriodEnd: 365,
    })
    expect(generateRebateAlerts([contract])).toEqual<RebateAlert[]>([])
  })

  it("emits approaching_next_tier at medium severity when 18% to go and 2 months velocity", () => {
    const contract = baseContract({
      id: "c-approach",
      name: "Approach Co",
      currentSpend: 820_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 246,
      daysUntilPeriodEnd: 365,
      additionalRebateIfReached: 12_000,
    })

    const alerts = generateRebateAlerts([contract])
    expect(alerts).toHaveLength(1)
    const [alert] = alerts
    expect(alert.kind).toBe("approaching_next_tier")
    expect(alert.severity).toBe("medium")
    expect(alert.contractId).toBe("c-approach")
    expect(alert.title).toBe("Approach Co approaching Tier 2 tier")
    expect(alert.valueReference).toBe(12_000)
  })

  it("emits at_tier_threshold at high severity when 3% to go and 1 month velocity (no approaching alert)", () => {
    const contract = baseContract({
      id: "c-close",
      name: "Close Corp",
      currentSpend: 970_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 291,
      daysUntilPeriodEnd: 365,
      additionalRebateIfReached: 5_000,
    })

    const alerts = generateRebateAlerts([contract])
    expect(alerts).toHaveLength(1)
    const [alert] = alerts
    expect(alert.kind).toBe("at_tier_threshold")
    expect(alert.severity).toBe("high")
    expect(alert.title).toBe("Close Corp is at the Tier 2 threshold")
  })

  it("emits missed_tier_opportunity at high severity when the period ends before velocity can reach the tier", () => {
    const contract = baseContract({
      id: "c-miss",
      name: "Missing Co",
      currentSpend: 400_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 60,
      daysUntilPeriodEnd: 50,
      additionalRebateIfReached: 25_000,
    })

    const alerts = generateRebateAlerts([contract])
    expect(alerts).toHaveLength(1)
    const [alert] = alerts
    expect(alert.kind).toBe("missed_tier_opportunity")
    expect(alert.severity).toBe("high")
    expect(alert.title).toBe(
      "Missing Co won't reach Tier 2 before the period ends",
    )
    expect(alert.valueReference).toBe(25_000)
  })

  it("gates the missed-tier alert on calendar days left while pacing on the days the feed covers", () => {
    const contract = baseContract({
      id: "c-lag",
      name: "Lag Co",
      currentSpend: 100_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 200,
      daysUntilPeriodEnd: 80,
      daysRemainingInData: 92,
      daysSinceData: 12,
      additionalRebateIfReached: 10_000,
    })

    expect(generateRebateAlerts([contract]).map((a) => a.kind)).toEqual(["missed_tier_opportunity"])
  })

  it("lets a single contract emit multiple alerts (approaching + missed opportunity)", () => {
    const contract = baseContract({
      id: "c-combo",
      name: "Combo LLC",
      currentSpend: 820_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 246,
      daysUntilPeriodEnd: 30,
      additionalRebateIfReached: 8_000,
    })

    const alerts = generateRebateAlerts([contract])
    const kinds = alerts.map((a) => a.kind).sort()
    expect(kinds).toEqual(["approaching_next_tier", "missed_tier_opportunity"])
    expect(alerts[0].severity).toBe("high")
    expect(alerts[1].severity).toBe("medium")
  })

  it("sorts alerts by severity descending, then by contract name ascending", () => {
    const highA = baseContract({
      id: "c-high-a",
      name: "Alpha Co",
      currentSpend: 970_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 291,
      daysUntilPeriodEnd: 365,
    })
    const highB = baseContract({
      id: "c-high-b",
      name: "Bravo Co",
      currentSpend: 970_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 291,
      daysUntilPeriodEnd: 365,
    })
    const med = baseContract({
      id: "c-med",
      name: "Charlie Co",
      currentSpend: 820_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 246,
      daysUntilPeriodEnd: 365,
    })

    const alerts = generateRebateAlerts([med, highB, highA])
    expect(alerts.map((a) => a.contractName)).toEqual([
      "Alpha Co",
      "Bravo Co",
      "Charlie Co",
    ])
    expect(alerts.map((a) => a.severity)).toEqual(["high", "high", "medium"])
  })

  it("formats dollar amounts in the alert message", () => {
    const contract = baseContract({
      currentSpend: 820_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 246,
      additionalRebateIfReached: 12_345,
    })

    const [alert] = generateRebateAlerts([contract])
    expect(alert.message).toContain("$180,000")
    expect(alert.message).toContain("$12,345")
  })

  it("treats zero velocity as infinite months and emits missed opportunity when the period is ending", () => {
    const contract = baseContract({
      id: "c-zero-vel",
      name: "Zero Velocity Co",
      currentSpend: 0,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 60,
      daysUntilPeriodEnd: 45,
      additionalRebateIfReached: 15_000,
    })

    const alerts = generateRebateAlerts([contract])
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe("missed_tier_opportunity")
    expect(alerts[0].severity).toBe("high")
  })

  it("references the supplied tier names in titles", () => {
    const contract = baseContract({
      id: "c-title",
      name: "Titled Corp",
      currentTierName: "Silver",
      nextTierName: "Platinum",
      currentSpend: 970_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 291,
      daysUntilPeriodEnd: 365,
    })

    const [alert] = generateRebateAlerts([contract])
    expect(alert.title).toBe("Titled Corp is at the Platinum threshold")
  })

  it("does not emit missed_tier_opportunity when the period has already ended (negative days)", () => {
    const contract = baseContract({
      id: "c-expired",
      name: "Expired Co",
      currentSpend: 400_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 240,
      daysUntilPeriodEnd: -5,
    })
    const alerts = generateRebateAlerts([contract])
    expect(alerts.map((a) => a.kind)).not.toContain("missed_tier_opportunity")
  })

  it("skips contracts already past the threshold (spendToGo <= 0)", () => {
    const contract = baseContract({
      currentSpend: 1_100_000,
      nextTierThreshold: 1_000_000,
    })
    expect(generateRebateAlerts([contract])).toEqual<RebateAlert[]>([])
  })

  it("approaching + missed co-emit puts missed (high) before approaching (medium)", () => {
    const contract = baseContract({
      id: "c-order",
      name: "Order Co",
      currentSpend: 820_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 246,
      daysUntilPeriodEnd: 30,
    })
    const alerts = generateRebateAlerts([contract])
    expect(alerts[0].kind).toBe("missed_tier_opportunity")
    expect(alerts[1].kind).toBe("approaching_next_tier")
  })
})

describe("missed_tier_opportunity compares against the open period's end", () => {
  it("fires when the period ends before the tier is reachable, even with years left on the contract", () => {
    const alerts = generateRebateAlerts([
      baseContract({
        currentSpend: 850_000,
        nextTierThreshold: 1_000_000,
        daysElapsedInPeriod: 510,
        daysUntilPeriodEnd: 45,
      }),
    ])
    expect(alerts.map((a) => a.kind)).toEqual(["missed_tier_opportunity", "approaching_next_tier"])
    expect(alerts.find((a) => a.kind === "missed_tier_opportunity")!.title).toBe(
      "Contract A won't reach Tier 2 before the period ends",
    )
  })

  it("stays quiet when the tier is reachable before the period ends", () => {
    const alerts = generateRebateAlerts([
      baseContract({
        currentSpend: 850_000,
        nextTierThreshold: 1_000_000,
        daysElapsedInPeriod: 255,
        daysUntilPeriodEnd: 60,
      }),
    ])
    expect(alerts.map((a) => a.kind)).toEqual(["approaching_next_tier"])
  })

  it("does not call a tier out of reach while the latest purchase data is more than 14 days old", () => {
    const stale = baseContract({
      currentSpend: 300_000,
      nextTierThreshold: 1_000_000,
      daysElapsedInPeriod: 250,
      daysUntilPeriodEnd: 30,
      daysSinceData: 20,
    })
    expect(generateRebateAlerts([stale]).map((a) => a.kind)).not.toContain("missed_tier_opportunity")
    expect(
      generateRebateAlerts([{ ...stale, daysSinceData: 10 }]).map((a) => a.kind),
    ).toContain("missed_tier_opportunity")
  })
})
