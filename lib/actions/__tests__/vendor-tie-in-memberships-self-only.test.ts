import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const { state, memberFindManyMock, bundleFindManyMock, cogAggregateMock, contractFindManyMock } =
  vi.hoisted(() => ({
    state: { divisionIds: undefined as string[] | undefined },
    memberFindManyMock: vi.fn(),
    bundleFindManyMock: vi.fn(),
    cogAggregateMock: vi.fn(),
    contractFindManyMock: vi.fn(),
  }))

vi.mock("@/lib/db", () => ({
  prisma: {
    tieInBundleMember: { findMany: memberFindManyMock },
    tieInBundle: { findMany: bundleFindManyMock },
    cOGRecord: { aggregate: cogAggregateMock },
    contract: { findMany: contractFindManyMock },
  },
}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "vendor-stryker", name: "Stryker" },
    user: { id: "u-1" },
    divisionIds: state.divisionIds,
  })),
}))
vi.mock("@/lib/actions/analytics/_telemetry", () => ({
  withTelemetry: (_name: string, _ctx: unknown, fn: () => unknown) => fn(),
}))

import { getVendorTieInBundleMemberships } from "@/lib/actions/analytics/vendor-tie-in-memberships"
import { ACCRUAL_SPEND_MATCH_STATUSES } from "@/lib/contracts/accrual-spend-filter"

const PRIMARY_CONTRACT_NAME = "Smith & Nephew Sports Medicine"
const PRIMARY_CONTRACT_NUMBER = "SN-2025-SM"
const OTHER_VENDOR_ID = "vendor-sn"
const OTHER_VENDOR_NAME = "Smith & Nephew"

async function load() {
  const result = await getVendorTieInBundleMemberships()
  if (!result.ok) throw new Error(result.error)
  return result.data
}

beforeEach(() => {
  vi.clearAllMocks()
  state.divisionIds = undefined
  memberFindManyMock.mockResolvedValue([
    {
      minimumSpend: 100_000,
      rebateContribution: 2.5,
      bundle: {
        id: "bundle-1",
        effectiveStart: new Date("2026-01-01T00:00:00Z"),
        effectiveEnd: new Date("2027-12-31T00:00:00Z"),
        facilityBonusRate: 1.5,
        _count: { members: 3 },
        primaryContract: {
          facilityId: "fac-1",
          facility: { name: "Lighthouse Surgical Center" },
          contractFacilities: [],
        },
      },
    },
  ])
  contractFindManyMock.mockResolvedValue([
    { id: "c-stryker-1", vendorId: "vendor-stryker", additionalVendorIds: [] },
  ])
  cogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: 80_000 } })
})

describe("getVendorTieInBundleMemberships — caller's own position only", () => {
  it("returns a neutral title, bundle-level facts and the caller's own figures", async () => {
    expect(await load()).toEqual([
      {
        id: "bundle-1",
        title: "Cross-vendor bundle at Lighthouse Surgical Center",
        facilityName: "Lighthouse Surgical Center",
        effectiveStart: "2026-01-01T00:00:00.000Z",
        effectiveEnd: "2027-12-31T00:00:00.000Z",
        facilityBonusRate: 1.5,
        membersTotal: 3,
        countsAllPurchases: false,
        self: {
          vendorId: "vendor-stryker",
          vendorName: "Stryker",
          minimumSpend: 100_000,
          rebateContribution: 2.5,
          currentSpend: 80_000,
          metPct: 80,
          compliant: false,
        },
      },
    ])
  })

  it("never selects the primary contract's identity, vendor or rates", async () => {
    await load()
    const args = memberFindManyMock.mock.calls[0]?.[0] as {
      where: Record<string, unknown>
      select: {
        bundle: {
          select: Record<string, unknown> & {
            primaryContract: { select: Record<string, unknown> }
          }
        }
      }
    }
    expect(args.where).toEqual({
      vendorId: "vendor-stryker",
      bundle: {
        complianceMode: "cross_vendor",
        primaryContract: { status: { in: ["active", "expiring", "expired"] } },
      },
    })
    expect(Object.keys(args.select.bundle.select.primaryContract.select).sort()).toEqual([
      "contractFacilities",
      "facility",
      "facilityId",
    ])
    expect(args.select.bundle.select).not.toHaveProperty("baseRate")
    expect(args.select.bundle.select).not.toHaveProperty("bonusRate")
    expect(args.select.bundle.select).not.toHaveProperty("primaryContractId")
  })

  it("never loads or returns other members", async () => {
    const rows = await load()
    expect(bundleFindManyMock).not.toHaveBeenCalled()
    const args = memberFindManyMock.mock.calls[0]?.[0] as {
      select: { bundle: { select: Record<string, unknown> } }
    }
    expect(args.select.bundle.select).not.toHaveProperty("members")
    expect(args.select.bundle.select._count).toEqual({ select: { members: true } })
    const json = JSON.stringify(rows)
    for (const leak of [
      OTHER_VENDOR_ID,
      OTHER_VENDOR_NAME,
      PRIMARY_CONTRACT_NAME,
      PRIMARY_CONTRACT_NUMBER,
    ]) {
      expect(json).not.toContain(leak)
    }
    expect(rows[0]).not.toHaveProperty("members")
    expect(rows[0]).not.toHaveProperty("primaryContract")
    expect(rows[0]).not.toHaveProperty("name")
  })

  it("reads self spend only on the caller's primary-owned contracts at the bundle's facility, inside the window", async () => {
    await load()
    expect(contractFindManyMock.mock.calls[0]?.[0]?.where).toEqual({
      AND: [
        { vendorId: "vendor-stryker" },
        { OR: [{ facilityId: "fac-1" }, { contractFacilities: { some: { facilityId: "fac-1" } } }] },
      ],
    })
    const args = cogAggregateMock.mock.calls[0]?.[0] as {
      where: {
        vendorId: unknown
        facilityId: unknown
        contractId: unknown
        matchStatus: unknown
        transactionDate: { gte: Date; lte: Date }
      }
    }
    expect(args.where.vendorId).toBe("vendor-stryker")
    expect(args.where.facilityId).toBe("fac-1")
    expect(args.where.contractId).toEqual({ in: ["c-stryker-1"] })
    expect(args.where.matchStatus).toEqual({ in: [...ACCRUAL_SPEND_MATCH_STATUSES] })
    expect(args.where.transactionDate.gte).toEqual(new Date("2026-01-01T00:00:00Z"))
    expect(args.where.transactionDate.lte.getTime()).toBeLessThanOrEqual(
      Math.min(Date.now(), new Date("2027-12-31T23:59:59.999Z").getTime()),
    )
  })

  it("counts every purchase from a caller with no contract at the facility, at that facility and inside the window only", async () => {
    contractFindManyMock.mockResolvedValue([])
    const [row] = await load()
    expect(row).toMatchObject({ countsAllPurchases: true, self: { currentSpend: 80_000 } })
    const where = cogAggregateMock.mock.calls[0]?.[0]?.where as Record<string, unknown>
    expect(Object.keys(where).sort()).toEqual(["facilityId", "transactionDate", "vendorId"])
    expect(where).toMatchObject({ vendorId: "vendor-stryker", facilityId: "fac-1" })
  })

  it("a bundle with no facility bonus rate or window returns nulls and reads every date through today", async () => {
    memberFindManyMock.mockResolvedValue([
      {
        minimumSpend: 100_000,
        rebateContribution: 2.5,
        bundle: {
          id: "bundle-2",
          effectiveStart: null,
          effectiveEnd: null,
          facilityBonusRate: null,
          _count: { members: 2 },
          primaryContract: {
            facilityId: "fac-1",
            facility: { name: "Lighthouse Surgical Center" },
            contractFacilities: [],
          },
        },
      },
    ])
    const [row] = await load()
    expect(row.facilityBonusRate).toBeNull()
    expect(row.effectiveStart).toBeNull()
    const where = cogAggregateMock.mock.calls[0]?.[0]?.where as Record<string, unknown>
    expect(where.transactionDate).toEqual({ lte: expect.any(Date) })
    expect((where.transactionDate as { lte: Date }).lte.getTime()).toBeLessThanOrEqual(Date.now())
  })

  it("meeting the minimum within half a cent is compliant", async () => {
    cogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: 99_999.996 } })
    const [row] = await load()
    expect(row.self.compliant).toBe(true)
  })

  it("a division-restricted caller gets [] without any query", async () => {
    state.divisionIds = ["div-recon"]
    expect(await load()).toEqual([])
    state.divisionIds = []
    expect(await load()).toEqual([])
    expect(memberFindManyMock).not.toHaveBeenCalled()
    expect(contractFindManyMock).not.toHaveBeenCalled()
    expect(cogAggregateMock).not.toHaveBeenCalled()
  })

  it("a database failure returns the fallback message, not the raw error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    memberFindManyMock.mockRejectedValue(new Error("connection to 10.0.0.1 refused"))
    const result = await getVendorTieInBundleMemberships()
    expect(result).toEqual({ ok: false, error: "Could not load tie-in bundle memberships." })
  })
})

describe("VendorTieInMembershipsCard", () => {
  const source = readFileSync(
    join(process.cwd(), "components/vendor/performance/vendor-tie-in-memberships-card.tsx"),
    "utf8",
  )

  it("renders without co-members, bundle-wide compliance or the primary contract", () => {
    expect(source).not.toMatch(/coMembers|membersCompliant|bundleCompliant|Co-members|primaryContract/)
  })

  it("titles each row with the neutral bundle title", () => {
    expect(source).toMatch(/\{bundle\.title\}/)
  })

  it("labels the spend basis, matched or all purchases", () => {
    expect(source).toMatch(/bundle\.countsAllPurchases/)
    expect(source).toMatch(/Counts only purchases tagged to your own contracts with this facility/)
  })

  it("says the bonus depends on every member when there is a facility bonus", () => {
    expect(source).toMatch(/every member meets its minimum/)
  })

  it("is hidden for an empty list", () => {
    expect(source).toMatch(/if \(!data \|\| data\.length === 0\) return null/)
  })
})
