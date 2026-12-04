import { describe, it, expect } from "vitest"
import {
  computeDashboardKPIs,
  type KPIInput,
  type KPIInputContract,
} from "../kpi-calc"

const ref = new Date("2026-04-18T00:00:00Z")

const daysFromRef = (days: number): Date => {
  const d = new Date(ref.getTime())
  d.setUTCDate(d.getUTCDate() + days)
  return d
}

const agg = (
  earnedYTD: number,
  collectedYTD: number,
  earnedLifetime = earnedYTD,
  collectedLifetime = collectedYTD,
  collectedOfEarnedYTD = collectedYTD,
  collectedOfEarnedLifetime = collectedLifetime,
): KPIInput["rebateAgg"] => ({
  earnedYTD,
  collectedYTD,
  collectedOfEarnedYTD,
  earnedLifetime,
  collectedLifetime,
  collectedOfEarnedLifetime,
})

const baseInput = (overrides: Partial<KPIInput> = {}): KPIInput => ({
  contracts: [],
  totalSpendYTD: 0,
  onContractSpendYTD: 0,
  rebateAgg: agg(0, 0),
  pendingAlerts: 0,
  referenceDate: ref,
  ...overrides,
})

describe("computeDashboardKPIs", () => {
  it("measures the lifetime collection rate as collected on ended rebates ÷ lifetime earned", () => {
    const k = computeDashboardKPIs(
      baseInput({ rebateAgg: agg(513_379.92, 14_501.53, 1_776_321.66, 900_000, 14_501.53, 866_268.67) }),
    )
    expect(k.rebateCollectionRateLifetime).toBeCloseTo(866_268.67 / 1_776_321.66, 10)
    expect(k.rebateCollectionRateYTD).toBeCloseTo(14_501.53 / 513_379.92, 10)
  })


  it("returns zeroed KPIs for empty input", () => {
    const k = computeDashboardKPIs(baseInput())
    expect(k).toEqual({
      totalContractValue: 0,
      totalSpendYTD: 0,
      onContractSpendYTD: 0,
      spendProgress: 0,
      totalRebatesEarnedYTD: 0,
      totalRebatesCollectedYTD: 0,
      rebateCollectionRateYTD: 0,
      rebateCollectionRateLifetime: 0,
      totalRebatesEarnedLifetime: 0,
      totalRebatesCollectedLifetime: 0,
      totalRebatesCollectedOnEarnedLifetime: 0,
      activeContractsCount: 0,
      expiringContractsCount: 0,
      pendingAlerts: 0,
    })
  })

  it("sums totalValue across the full portfolio (everything except expired) — Charles R5.37", () => {
    const contracts: KPIInputContract[] = [
      { status: "active", totalValue: 1000, expirationDate: daysFromRef(365) },
      { status: "expiring", totalValue: 500, expirationDate: daysFromRef(30) },
      { status: "expired", totalValue: 9999, expirationDate: daysFromRef(-10) },
      { status: "draft", totalValue: 7777, expirationDate: null },
      { status: "pending", totalValue: 250, expirationDate: null },
    ]
    const k = computeDashboardKPIs(baseInput({ contracts }))
    expect(k.totalContractValue).toBe(9527)
  })

  it("buckets an active contract within 90 days as expiring", () => {
    const contracts: KPIInputContract[] = [
      { status: "active", totalValue: 200, expirationDate: daysFromRef(45) },
    ]
    const k = computeDashboardKPIs(baseInput({ contracts }))
    expect(k.activeContractsCount).toBe(0)
    expect(k.expiringContractsCount).toBe(1)
  })

  it("treats active contracts with no expirationDate as active", () => {
    const contracts: KPIInputContract[] = [
      { status: "active", totalValue: 100, expirationDate: null },
      { status: "active", totalValue: 200, expirationDate: daysFromRef(365) },
    ]
    const k = computeDashboardKPIs(baseInput({ contracts }))
    expect(k.activeContractsCount).toBe(2)
    expect(k.expiringContractsCount).toBe(0)
  })

  it("computes spendProgress and clamps to 0-1", () => {
    const contracts: KPIInputContract[] = [
      { status: "active", totalValue: 1000, expirationDate: daysFromRef(365) },
    ]
    const k = computeDashboardKPIs(
      baseInput({ contracts, totalSpendYTD: 250 }),
    )
    expect(k.spendProgress).toBeCloseTo(0.25)

    const over = computeDashboardKPIs(
      baseInput({ contracts, totalSpendYTD: 5000 }),
    )
    expect(over.spendProgress).toBe(1)
  })

  it("returns spendProgress=0 when totalContractValue is 0", () => {
    const k = computeDashboardKPIs(baseInput({ totalSpendYTD: 1000 }))
    expect(k.spendProgress).toBe(0)
  })

  it("computes rebateCollectionRateYTD and clamps", () => {
    const k = computeDashboardKPIs(
      baseInput({ rebateAgg: agg(1000, 250) }),
    )
    expect(k.rebateCollectionRateYTD).toBeCloseTo(0.25)

    const over = computeDashboardKPIs(
      baseInput({ rebateAgg: agg(100, 500) }),
    )
    expect(over.rebateCollectionRateYTD).toBe(1)
  })

  it("rates collection on the rebates earned this year, not on cash received this year", () => {
    const k = computeDashboardKPIs(
      baseInput({ rebateAgg: agg(33_652.03, 310_421.51, 1_068_715.98, 906_383.62, 23_013.26) }),
    )
    expect(k.totalRebatesCollectedYTD).toBe(310_421.51)
    expect(k.rebateCollectionRateYTD).toBeCloseTo(23_013.26 / 33_652.03, 9)
    expect(k.rebateCollectionRateYTD).toBeLessThanOrEqual(1)
  })

  it("returns rebateCollectionRateYTD=0 when earned is 0", () => {
    const k = computeDashboardKPIs(
      baseInput({ rebateAgg: agg(0, 50) }),
    )
    expect(k.rebateCollectionRateYTD).toBe(0)
  })

  it("passes through totals and pendingAlerts", () => {
    const k = computeDashboardKPIs(
      baseInput({
        totalSpendYTD: 123,
        rebateAgg: agg(1000, 400, 3000, 900),
        pendingAlerts: 7,
      }),
    )
    expect(k.totalSpendYTD).toBe(123)
    expect(k.totalRebatesEarnedYTD).toBe(1000)
    expect(k.totalRebatesCollectedYTD).toBe(400)
    expect(k.rebateCollectionRateYTD).toBeCloseTo(0.4)
    expect(k.totalRebatesEarnedLifetime).toBe(3000)
    expect(k.totalRebatesCollectedLifetime).toBe(900)
    expect(k.pendingAlerts).toBe(7)
  })

  it("mixes active, expiring, expired, and draft across the portfolio; a stored 'expiring' 120 days out stays expiring", () => {
    const contracts: KPIInputContract[] = [
      { status: "active", totalValue: 1000, expirationDate: daysFromRef(365) },
      { status: "active", totalValue: 500, expirationDate: daysFromRef(30) },
      { status: "expiring", totalValue: 700, expirationDate: daysFromRef(120) },
      { status: "expired", totalValue: 250, expirationDate: daysFromRef(-30) },
      { status: "draft", totalValue: 999, expirationDate: null },
    ]
    const k = computeDashboardKPIs(
      baseInput({
        contracts,
        totalSpendYTD: 600,
        rebateAgg: agg(100, 50),
        pendingAlerts: 3,
      }),
    )
    expect(k.activeContractsCount).toBe(1)
    expect(k.expiringContractsCount).toBe(2)
    expect(k.totalContractValue).toBe(3199)
    expect(k.spendProgress).toBeCloseTo(600 / 3199)
    expect(k.rebateCollectionRateYTD).toBeCloseTo(0.5)
    expect(k.pendingAlerts).toBe(3)
  })

  it("treats expired active contracts (past date) as non-live — neither active nor expiring", () => {
    const contracts: KPIInputContract[] = [
      { status: "active", totalValue: 1000, expirationDate: daysFromRef(-5) },
    ]
    const k = computeDashboardKPIs(baseInput({ contracts }))
    expect(k.activeContractsCount).toBe(0)
    expect(k.expiringContractsCount).toBe(0)
    expect(k.totalContractValue).toBe(1000)
  })

  it("defaults referenceDate to now when omitted", () => {
    const contracts: KPIInputContract[] = [
      {
        status: "active",
        totalValue: 42,
        expirationDate: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
      },
    ]
    const k = computeDashboardKPIs({
      contracts,
      totalSpendYTD: 0,
      onContractSpendYTD: 0,
      rebateAgg: agg(0, 0),
      pendingAlerts: 0,
    })
    expect(k.activeContractsCount).toBe(1)
  })
})
