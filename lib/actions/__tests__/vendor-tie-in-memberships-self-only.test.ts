import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const { state, memberFindManyMock, tieInFindManyMock, cogAggregateMock, contractFindManyMock } = vi.hoisted(() => ({
  state: { divisionIds: undefined as string[] | undefined },
  memberFindManyMock: vi.fn(),
  tieInFindManyMock: vi.fn(),
  cogAggregateMock: vi.fn(),
  contractFindManyMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    crossVendorTieInMember: { findMany: memberFindManyMock },
    crossVendorTieIn: { findMany: tieInFindManyMock },
    cOGRecord: { aggregate: cogAggregateMock },
    contract: { findMany: contractFindManyMock },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireFacility: vi.fn() }))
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

import { getVendorCrossVendorTieInMemberships } from "@/lib/actions/analytics/cross-vendor-tie-in"
import { ACCRUAL_SPEND_MATCH_STATUSES } from "@/lib/contracts/accrual-spend-filter"

const OTHER_VENDOR_ID = "vendor-medtronic"
const OTHER_VENDOR_NAME = "Medtronic"

beforeEach(() => {
  vi.clearAllMocks()
  state.divisionIds = undefined
  memberFindManyMock.mockResolvedValue([
    {
      minimumSpend: 100_000,
      rebateContribution: 2.5,
      crossVendorTieIn: {
        id: "tie-1",
        name: "Ortho Bundle",
        status: "active",
        effectiveDate: new Date("2026-01-01T00:00:00Z"),
        expirationDate: new Date("2027-12-31T00:00:00Z"),
        facilityId: "fac-1",
        facilityBonusRate: 1.5,
        facilityBonusRequirement: "all_compliant",
        facility: { name: "Lighthouse Surgical Center" },
        _count: { members: 3 },
      },
    },
  ])
  contractFindManyMock.mockResolvedValue([
    { id: "c-stryker-1", vendorId: "vendor-stryker", additionalVendorIds: [] },
  ])
  cogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: 80_000 } })
})

describe("getVendorCrossVendorTieInMemberships — caller's own position only", () => {
  it("returns bundle facts, the caller's own figures and a member count", async () => {
    const rows = await getVendorCrossVendorTieInMemberships()
    expect(rows).toEqual([
      {
        id: "tie-1",
        name: "Ortho Bundle",
        status: "active",
        effectiveDate: "2026-01-01T00:00:00.000Z",
        expirationDate: "2027-12-31T00:00:00.000Z",
        facilityName: "Lighthouse Surgical Center",
        facilityBonusRate: 1.5,
        facilityBonusRequirement: "all_compliant",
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

  it("contains no other vendor's id, name, contribution or compliance", async () => {
    const rows = await getVendorCrossVendorTieInMemberships()
    const json = JSON.stringify(rows)
    expect(json).not.toContain(OTHER_VENDOR_ID)
    expect(json).not.toContain(OTHER_VENDOR_NAME)
    expect(rows[0]).not.toHaveProperty("coMembers")
    expect(rows[0]).not.toHaveProperty("membersCompliant")
    expect(rows[0]).not.toHaveProperty("bundleCompliant")
  })

  it("counts every purchase from a caller with no contract at the facility, at that facility and inside the window only", async () => {
    contractFindManyMock.mockResolvedValue([])
    const rows = await getVendorCrossVendorTieInMemberships()
    expect(rows[0]).toMatchObject({ countsAllPurchases: true, self: { currentSpend: 80_000 } })
    const { where } = cogAggregateMock.mock.calls[0]?.[0] as {
      where: { transactionDate: { gte: Date; lte: Date } }
    }
    expect(Object.keys(where).sort()).toEqual(["facilityId", "transactionDate", "vendorId"])
    expect(where).toMatchObject({ vendorId: "vendor-stryker", facilityId: "fac-1" })
    expect(where.transactionDate.gte).toEqual(new Date("2026-01-01T00:00:00Z"))
  })

  it("loads only the caller's member rows and never other members' vendors", async () => {
    await getVendorCrossVendorTieInMemberships()
    expect(tieInFindManyMock).not.toHaveBeenCalled()
    const args = memberFindManyMock.mock.calls[0]?.[0] as {
      where: { vendorId: string }
      select: { crossVendorTieIn: { select: Record<string, unknown> } }
    }
    expect(args.where.vendorId).toBe("vendor-stryker")
    expect(args.select.crossVendorTieIn.select).not.toHaveProperty("members")
    expect(args.select.crossVendorTieIn.select._count).toEqual({ select: { members: true } })
  })

  it("reads the caller's matched spend on its own primary contracts at the facility, inside the tie-in window", async () => {
    await getVendorCrossVendorTieInMemberships()
    const contractWhere = contractFindManyMock.mock.calls[0]?.[0]?.where
    expect(contractWhere).toEqual({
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
    expect(args.where.transactionDate.lte.getTime()).toBeGreaterThanOrEqual(
      new Date("2027-12-31T00:00:00Z").getTime(),
    )
  })

  it("own compliance is computed by vendor id: meeting the minimum is compliant", async () => {
    cogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: 99_999.996 } })
    const [row] = await getVendorCrossVendorTieInMemberships()
    expect(row.self.compliant).toBe(true)
  })

  it("a division-restricted caller gets [] without any query", async () => {
    state.divisionIds = ["div-recon"]
    expect(await getVendorCrossVendorTieInMemberships()).toEqual([])
    state.divisionIds = []
    expect(await getVendorCrossVendorTieInMemberships()).toEqual([])
    expect(memberFindManyMock).not.toHaveBeenCalled()
    expect(cogAggregateMock).not.toHaveBeenCalled()
  })
})

describe("VendorTieInMembershipsCard", () => {
  const source = readFileSync(
    join(process.cwd(), "components/vendor/performance/vendor-tie-in-memberships-card.tsx"),
    "utf8",
  )

  it("renders without co-members or bundle-wide compliance", () => {
    expect(source).not.toMatch(/coMembers|membersCompliant|bundleCompliant|Co-members/)
  })

  it("says the bonus depends on every member when the requirement is all_compliant", () => {
    expect(source).toMatch(/every member meets its minimum/)
  })

  it("is hidden for an empty list", () => {
    expect(source).toMatch(/if \(!data \|\| data\.length === 0\) return null/)
  })
})
