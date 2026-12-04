import { describe, it, expect, vi } from "vitest"
import { synthesizeAlertsForFacility, type SynthBundle } from "@/lib/alerts/synthesizer"
import { deriveBundleShortfalls } from "@/lib/contracts/bundle-shortfalls"
import { evaluateBundle } from "@/lib/contracts/bundle-evaluate"
import { vendorTieInSelfPosition } from "@/lib/contracts/vendor-tie-in-position"
import { computeCrossVendorTieInStatus } from "@/lib/contracts/bundle-compute"
import { ACCRUAL_SPEND_MATCH_STATUSES } from "@/lib/contracts/accrual-spend-filter"

const MIN = 50_000
const WITHIN_HALF_CENT = MIN - 0.004
const SHORT_A_CENT = MIN - 0.01

function bundle(currentSpend: number): SynthBundle {
  return {
    bundleId: "b1",
    bundleLabel: "Arthrex bundle",
    primaryContractId: "c1",
    complianceMode: "all_or_nothing",
    members: [{ entityId: "c1", entityName: "Arthrex", currentSpend, minimumSpend: MIN }],
  }
}

function alertsFor(currentSpend: number) {
  return synthesizeAlertsForFacility({
    facilityId: "f1",
    now: new Date("2026-12-04T00:00:00Z"),
    cogRecords: [],
    contracts: [],
    rebates: [],
    paymentSchedules: [],
    bundles: [bundle(currentSpend)],
    existingAlerts: [],
  }).toCreate.filter((a) => a.alertType === "tie_in_at_risk")
}

function evaluated(currentSpend: number) {
  return evaluateBundle(
    "all_or_nothing",
    { baseRate: 2, bonusRate: null, acceleratorMultiplier: null, facilityBonusRate: null },
    [
      {
        memberId: "m1",
        contractId: "c1",
        vendorId: null,
        contractName: "Arthrex",
        vendorName: null,
        minimumSpend: MIN,
        weightPercent: 100,
        rebateContribution: null,
        currentSpend,
      },
    ],
  )
}

describe("tie-in bundle status agrees on every surface (meetsBundleMinimum)", () => {
  it.each([
    [WITHIN_HALF_CENT, true],
    [MIN, true],
    [SHORT_A_CENT, false],
  ])("spend %d against a $50,000 minimum: met = %s", (spend, met) => {
    const status = evaluated(spend)
    expect(status.members[0].compliant).toBe(met)
    expect(alertsFor(spend)).toHaveLength(met ? 0 : 1)
    expect(
      deriveBundleShortfalls({ bundleId: "b1", bundleLabel: "x", status }).hasShortfalls,
    ).toBe(!met)
    expect(
      vendorTieInSelfPosition({
        vendorId: "v",
        vendorName: "V",
        minimumSpend: MIN,
        rebateContribution: 1,
        currentSpend: spend,
      }).compliant,
    ).toBe(met)
  })
})

describe("computeCrossVendorTieInStatus — the optimizer card's spend basis", () => {
  it("reads matched spend for each vendor at the facility inside the tie-in window, and evaluates it as a cross-vendor bundle", async () => {
    const aggregate = vi.fn(async (args: { where: { vendorId: string } }) => ({
      _sum: { extendedPrice: args.where.vendorId === "v-a" ? 120_000 : 30_000 },
    }))
    const db = {
      contract: { findMany: vi.fn(async () => [{ id: "c-a" }, { id: "c-b" }]) },
      cOGRecord: { aggregate },
    }
    const start = new Date("2026-01-01T00:00:00Z")
    const end = new Date("2026-12-31T00:00:00Z")
    const status = await computeCrossVendorTieInStatus(db as never, {
      id: "t1",
      facilityId: "f1",
      facilityBonusRate: 1,
      facilityBonusRequirement: "all_compliant",
      effectiveDate: start,
      expirationDate: end,
      members: [
        { id: "m-a", vendorId: "v-a", minimumSpend: 100_000, rebateContribution: 2, vendor: { name: "A" } },
        { id: "m-b", vendorId: "v-b", minimumSpend: 50_000, rebateContribution: 3, vendor: { name: "B" } },
      ],
    })

    for (const [args] of aggregate.mock.calls) {
      const where = args.where as unknown as Record<string, unknown>
      expect(where.facilityId).toBe("f1")
      expect(where.contractId).toEqual({ in: ["c-a", "c-b"] })
      expect(where.matchStatus).toEqual({ in: [...ACCRUAL_SPEND_MATCH_STATUSES] })
      expect((where.transactionDate as { gte: Date }).gte).toEqual(start)
      expect((where.transactionDate as { lte: Date }).lte.getTime()).toBeGreaterThanOrEqual(end.getTime())
    }
    expect(status.complianceMode).toBe("cross_vendor")
    expect(status.members.map((m) => m.compliant)).toEqual([true, false])
    expect(status.crossVendor?.vendorRebateTotal).toBeCloseTo(2_400, 2)
    expect(status.crossVendor?.facilityBonus).toBe(0)
  })
})
