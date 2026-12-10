import { describe, it, expect, vi } from "vitest"
import { synthesizeAlertsForFacility, type SynthBundle } from "@/lib/alerts/synthesizer"
import { deriveBundleShortfalls } from "@/lib/contracts/bundle-shortfalls"
import { evaluateBundle } from "@/lib/contracts/bundle-evaluate"
import { vendorTieInSelfPosition } from "@/lib/contracts/vendor-tie-in-position"
import { computeBundleStatus, computeCrossVendorTieInStatus } from "@/lib/contracts/bundle-compute"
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
      contract: { findMany: vi.fn(async () => [
          { id: "c-a", vendorId: "v-a", additionalVendorIds: [] },
          { id: "c-b", vendorId: "v-x", additionalVendorIds: ["v-b"] },
        ]),
      },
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
    expect(status.members.map((m) => m.countsAllPurchases)).toEqual([false, false])
    expect(status.complianceMode).toBe("cross_vendor")
    expect(status.members.map((m) => m.compliant)).toEqual([true, false])
    expect(status.crossVendor?.vendorRebateTotal).toBeCloseTo(2_400, 2)
    expect(status.crossVendor?.facilityBonus).toBe(0)
  })
})

describe("vendor-only bundle members without a contract", () => {
  const start = new Date("2026-01-01T00:00:00Z")
  const end = new Date("2026-12-31T00:00:00Z")

  function setup() {
    const aggregate = vi.fn(async (args: { where: Record<string, unknown> }) => ({
      _sum: {
        extendedPrice:
          "contractId" in args.where ? 400 : args.where.vendorId === "v-none" ? 967 : 0,
      },
    }))
    const contractFindMany = vi.fn(async (_args: unknown) => [
      { id: "c-a", vendorId: "v-a", additionalVendorIds: [] },
    ])
    const db = {
      tieInBundle: {
        findUnique: vi.fn(async () => ({
          id: "b1",
          complianceMode: "cross_vendor",
          effectiveStart: start,
          effectiveEnd: end,
          baseRate: 0,
          bonusRate: null,
          acceleratorMultiplier: null,
          bonusMultiplier: null,
          facilityBonusRate: 1,
          primaryContract: { facilityId: "f1", contractFacilities: [] },
          members: ["v-a", "v-none"].map((vendorId) => ({
            id: `m-${vendorId}`,
            contractId: null,
            vendorId,
            contract: null,
            minimumSpend: 900,
            weightPercent: 0,
            rebateContribution: 2,
          })),
        })),
      },
      vendor: {
        findMany: vi.fn(async () => [
          { id: "v-a", name: "A" },
          { id: "v-none", name: "Zimmer" },
        ]),
      },
      contract: { findMany: contractFindMany },
      cOGRecord: { aggregate },
    }
    return { db, aggregate, contractFindMany }
  }

  it("counts all of the vendor's purchases, while a contracted vendor still counts matched ones only", async () => {
    const { db, aggregate } = setup()
    const status = await computeBundleStatus(db as never, "b1", "f1")
    expect(status?.members.map((m) => [m.vendorId, m.currentSpend, m.compliant, m.countsAllPurchases])).toEqual([
      ["v-a", 400, false, false],
      ["v-none", 967, true, true],
    ])
    const where = aggregate.mock.calls.map(([a]) => a.where)
    const contracted = where.find((w) => w.vendorId === "v-a")
    const uncontracted = where.find((w) => w.vendorId === "v-none")
    expect(contracted).toMatchObject({
      contractId: { in: ["c-a"] },
      matchStatus: { in: [...ACCRUAL_SPEND_MATCH_STATUSES] },
      facilityId: "f1",
    })
    expect(uncontracted).not.toHaveProperty("contractId")
    expect(uncontracted).not.toHaveProperty("matchStatus")
    expect(uncontracted).toMatchObject({ facilityId: "f1" })
    expect(uncontracted?.transactionDate).toEqual(contracted?.transactionDate)
  })

  it("judges 'no contract' on engine-eligible contracts that overlap the bundle window", async () => {
    const { db, contractFindMany } = setup()
    await computeBundleStatus(db as never, "b1", "f1")
    const wheres = contractFindMany.mock.calls.map(([a]) => JSON.stringify(a))
    const eligibility = wheres.filter((w) => w.includes("expirationDate"))
    expect(eligibility).toHaveLength(1)
    expect(eligibility[0]).toContain('"expirationDate":{"gte":"2026-01-01')
    expect(eligibility[0]).toContain('"effectiveDate":{"lte":"2026-12-31')
    expect(eligibility[0]).toContain('"status":{"in":["active","expiring","expired"]}')
  })
})
