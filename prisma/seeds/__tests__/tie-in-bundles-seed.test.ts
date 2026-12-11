import { describe, it, expect, vi } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import { seedTieInBundles, LIGHTHOUSE_ORTHO_BUNDLE_MEMBERS } from "../tie-in-bundles"
import type { Vendors } from "../vendors"
import type { Contracts } from "../contracts"
import { computeBundleStatus } from "@/lib/contracts/bundle-compute"
import { ACCRUAL_SPEND_MATCH_STATUSES } from "@/lib/contracts/accrual-spend-filter"

type SeededMember = {
  vendorId: string
  weightPercent: number
  minimumSpend: number
  rebateContribution: number
}

type SeededBundle = {
  primaryContractId: string
  complianceMode: string
  facilityBonusRate: number
  effectiveStart: Date
  effectiveEnd: Date
  members: { create: SeededMember[] }
}

const VENDOR_IDS = { stryker: "v-stryker", smithNephew: "v-sn", arthrex: "v-arthrex" }
const LSC = "fac-lsc"

async function seeded(): Promise<SeededBundle> {
  const create = vi.fn(async ({ data }: { data: SeededBundle }) => ({ id: "bundle-1", ...data }))
  const prisma = { tieInBundle: { create } } as unknown as PrismaClient
  await seedTieInBundles(prisma, {
    vendors: {
      stryker: { id: VENDOR_IDS.stryker },
      smithNephew: { id: VENDOR_IDS.smithNephew },
      arthrex: { id: VENDOR_IDS.arthrex },
    } as unknown as Vendors,
    contracts: { snSports: { id: "c-sn-sports" } } as unknown as Contracts,
  })
  return create.mock.calls[0][0].data
}

describe("seeded Lighthouse Ortho Bundle", () => {
  it("is a cross_vendor TieInBundle with the legacy tie-in's vendor-only members, window and bonus", async () => {
    const data = await seeded()
    expect(data.complianceMode).toBe("cross_vendor")
    expect(data.primaryContractId).toBe("c-sn-sports")
    expect(data.facilityBonusRate).toBe(1)
    expect(data.members.create).toEqual([
      { vendorId: VENDOR_IDS.stryker, weightPercent: 0, minimumSpend: 1_500_000, rebateContribution: 2.5 },
      { vendorId: VENDOR_IDS.smithNephew, weightPercent: 0, minimumSpend: 600_000, rebateContribution: 2 },
      { vendorId: VENDOR_IDS.arthrex, weightPercent: 0, minimumSpend: 400_000, rebateContribution: 2 },
    ])
    expect(data.members.create.every((m) => !("contractId" in m))).toBe(true)
    const days = (data.effectiveEnd.getTime() - data.effectiveStart.getTime()) / 86_400_000
    expect(days).toBeGreaterThan(729)
    expect(days).toBeLessThan(733)
  })

  it("evaluates through computeBundleStatus as a cross-vendor bundle at Lighthouse Surgical Center", async () => {
    const data = await seeded()
    const spendByVendor: Record<string, number> = {
      [VENDOR_IDS.stryker]: 1_600_000,
      [VENDOR_IDS.smithNephew]: 650_000,
      [VENDOR_IDS.arthrex]: 300_000,
    }
    const aggregate = vi.fn(async (args: { where: { vendorId: string } }) => ({
      _sum: { extendedPrice: spendByVendor[args.where.vendorId] ?? 0 },
    }))
    const db = {
      tieInBundle: {
        findUnique: vi.fn(async () => ({
          id: "bundle-1",
          complianceMode: data.complianceMode,
          baseRate: null,
          bonusRate: null,
          acceleratorMultiplier: null,
          bonusMultiplier: null,
          facilityBonusRate: data.facilityBonusRate,
          effectiveStart: data.effectiveStart,
          effectiveEnd: data.effectiveEnd,
          primaryContract: { facilityId: LSC, contractFacilities: [] },
          members: data.members.create.map((m, i) => ({
            id: `m-${i}`,
            contractId: null,
            contract: null,
            vendorId: m.vendorId,
            weightPercent: m.weightPercent,
            minimumSpend: m.minimumSpend,
            rebateContribution: m.rebateContribution,
          })),
        })),
      },
      vendor: {
        findMany: vi.fn(async () => [
          { id: VENDOR_IDS.stryker, name: "Stryker" },
          { id: VENDOR_IDS.smithNephew, name: "Smith & Nephew" },
          { id: VENDOR_IDS.arthrex, name: "Arthrex" },
        ]),
      },
      contract: {
        findMany: vi.fn(async () => [
          { id: "c-1", vendorId: VENDOR_IDS.stryker, additionalVendorIds: [] },
          { id: "c-2", vendorId: VENDOR_IDS.smithNephew, additionalVendorIds: [VENDOR_IDS.arthrex] },
        ]),
      },
      cOGRecord: { aggregate },
    }

    const status = await computeBundleStatus(db as never, "bundle-1", LSC)

    expect(status?.complianceMode).toBe("cross_vendor")
    expect(status?.members.map((m) => m.label)).toEqual(["Stryker", "Smith & Nephew", "Arthrex"])
    expect(status?.members.map((m) => m.compliant)).toEqual([true, true, false])
    expect(status?.crossVendor?.allCompliant).toBe(false)
    expect(status?.crossVendor?.facilityBonus).toBe(0)
    expect(status?.crossVendor?.vendorRebateTotal).toBeCloseTo(
      1_600_000 * 0.025 + 650_000 * 0.02,
      2,
    )
    expect(aggregate).toHaveBeenCalledTimes(LIGHTHOUSE_ORTHO_BUNDLE_MEMBERS.length)
    for (const [args] of aggregate.mock.calls) {
      const where = args.where as unknown as Record<string, unknown>
      expect(where.facilityId).toBe(LSC)
      expect(where.contractId).toEqual({ in: ["c-1", "c-2"] })
      expect(where.matchStatus).toEqual({ in: [...ACCRUAL_SPEND_MATCH_STATUSES] })
    }
  })
})
