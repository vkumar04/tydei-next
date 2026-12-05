import { describe, it, expect, vi, beforeEach } from "vitest"
import { excludeVendorProposalAlerts } from "@/lib/alerts/vendor-proposal-filter"

const mocks = vi.hoisted(() => ({
  pendingCreate: vi.fn(),
  pendingFindMany: vi.fn(),
  pendingFindFirst: vi.fn(),
  pendingDelete: vi.fn(),
  alertCreate: vi.fn(),
  alertFindMany: vi.fn(),
  alertFindFirst: vi.fn(),
  alertDelete: vi.fn(),
  alertCount: vi.fn(),
  alertGroupBy: vi.fn(),
  vendorFindUnique: vi.fn(),
  notificationCreateMany: vi.fn(),
  pendingUpdate: vi.fn(),
  divisionIds: vi.fn<() => Promise<string[] | undefined>>(async () => undefined),
}))

vi.mock("@/lib/divisions/caller-divisions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/divisions/caller-divisions")>()),
  callerVendorDivisionIds: mocks.divisionIds,
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn(async () => ({ tier: "admin", side: "vendor" })),
  getCurrentAccessContext: vi.fn(async () => ({ tier: "super", side: "vendor" })),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    pendingContract: {
      create: mocks.pendingCreate,
      findMany: mocks.pendingFindMany,
      findFirst: mocks.pendingFindFirst,
      delete: mocks.pendingDelete,
      update: mocks.pendingUpdate,
    },
    alert: {
      create: mocks.alertCreate,
      findMany: mocks.alertFindMany,
      findFirst: mocks.alertFindFirst,
      delete: mocks.alertDelete,
      count: mocks.alertCount,
      groupBy: mocks.alertGroupBy,
    },
    vendor: { findUnique: mocks.vendorFindUnique },
    notification: { createMany: mocks.notificationCreateMany },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({
    vendor: { id: "vend-1", name: "Acme" },
    user: { id: "u-vendor" },
  })),
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "u-facility" },
  })),
}))

import {
  createProposal,
  deleteProposal,
  getVendorProposalDetail,
  getVendorProposals,
  updateProposalOpportunity,
} from "@/lib/actions/prospective"
import { isActionFailure } from "@/lib/action-result"
import { SHARED_ARTIFACT_READ_ONLY } from "@/lib/divisions/vendor-artifact-scope"
import { getVendorAlerts } from "@/lib/actions/vendor-alerts"

beforeEach(() => {
  mocks.divisionIds.mockResolvedValue(undefined)
  vi.clearAllMocks()
  mocks.pendingFindMany.mockResolvedValue([])
  mocks.alertFindMany.mockResolvedValue([])
  mocks.alertCount.mockResolvedValue(0)
  mocks.alertGroupBy.mockResolvedValue([])
  mocks.vendorFindUnique.mockResolvedValue(null)
  mocks.notificationCreateMany.mockResolvedValue({ count: 0 })
})

const flush = () => new Promise((r) => setTimeout(r, 0))

describe("createProposal", () => {
  const input = {
    vendorId: "vend-1",
    facilityIds: ["f-1", "f-2"],
    pricingItems: [
      { vendorItemNo: "SKU-1", proposedPrice: 100, quantity: 2 },
      { vendorItemNo: "SKU-2", proposedPrice: 50 },
    ],
    terms: { contractLength: 24, startDate: "2026-06-01" },
  }

  it("persists a draft PendingContract with the kind discriminator — no Alert write", async () => {
    mocks.pendingCreate.mockResolvedValue({
      id: "pc-1",
      submittedAt: new Date("2026-06-01T00:00:00.000Z"),
    })

    const result = await createProposal(input)

    expect(mocks.pendingCreate).toHaveBeenCalledTimes(1)
    const data = mocks.pendingCreate.mock.calls[0][0].data
    expect(data.status).toBe("draft")
    expect(data.facilityId).toBeNull()
    expect(data.vendorId).toBe("vend-1")
    expect(data.pricingData.kind).toBe("vendor_proposal")
    expect(data.pricingData.facilityIds).toEqual(["f-1", "f-2"])
    expect(mocks.alertCreate).not.toHaveBeenCalled()

    if (isActionFailure(result)) throw new Error(result.error)
    expect(result.id).toBe("pc-1")
    expect(result.itemCount).toBe(2)
    expect(result.totalProposedCost).toBe(250)
  })

  it("fans out a real in-app notification to vendor org members", async () => {
    mocks.pendingCreate.mockResolvedValue({
      id: "pc-1",
      submittedAt: new Date("2026-06-01T00:00:00.000Z"),
    })
    mocks.vendorFindUnique.mockResolvedValue({
      organization: {
        members: [{ user: { id: "u-1" } }, { user: { id: "u-2" } }],
      },
    })
    mocks.notificationCreateMany.mockResolvedValue({ count: 2 })

    await createProposal(input)
    await flush()

    expect(mocks.notificationCreateMany).toHaveBeenCalledTimes(1)
    const rows = mocks.notificationCreateMany.mock.calls[0][0].data
    expect(rows.map((r: { userId: string }) => r.userId).sort()).toEqual([
      "u-1",
      "u-2",
    ])
    expect(rows[0].type).toBe("vendor_proposal_created")
    expect(rows[0].actionUrl).toBe("/vendor/prospective")
  })
})

describe("getVendorProposals", () => {
  it("merges draft PendingContract rows with legacy alert rows, newest first", async () => {
    mocks.pendingFindMany.mockResolvedValue([
      {
        id: "pc-1",
        submittedAt: new Date("2026-06-02T00:00:00.000Z"),
        pricingData: {
          kind: "vendor_proposal",
          facilityIds: ["f-1"],
          pricingItems: [{}],
          totalCost: 500,
          terms: { contractLength: 12 },
        },
      },
    ])
    mocks.alertFindMany.mockResolvedValue([
      {
        id: "al-1",
        createdAt: new Date("2026-05-01T00:00:00.000Z"),
        metadata: {
          type: "vendor_proposal",
          facilityIds: ["f-2", "f-3"],
          pricingItems: [{}, {}],
          totalCost: 900,
        },
      },
    ])

    const rows = await getVendorProposals()

    expect(rows.map((r) => r.id)).toEqual(["pc-1", "al-1"])
    expect(rows[0].totalProposedCost).toBe(500)
    expect(rows[0].contractLengthMonths).toBe(12)
    expect(rows[1].itemCount).toBe(2)
    expect(rows[1].facilityIds).toEqual(["f-2", "f-3"])

    const pendingWhere = mocks.pendingFindMany.mock.calls[0][0].where
    expect(pendingWhere.AND).toEqual([
      { vendorId: "vend-1" },
      { status: "draft", pricingData: { path: ["kind"], equals: "vendor_proposal" } },
      {},
    ])
    const alertWhere = mocks.alertFindMany.mock.calls[0][0].where
    expect(alertWhere.metadata).toEqual({
      path: ["type"],
      equals: "vendor_proposal",
    })
  })
})

describe("deleteProposal", () => {
  it("deletes the draft PendingContract row when present", async () => {
    mocks.pendingFindFirst.mockResolvedValue({ id: "pc-1", vendorDivisionId: null })

    await deleteProposal("pc-1")

    expect(mocks.pendingDelete).toHaveBeenCalledWith({ where: { id: "pc-1" } })
    expect(mocks.alertDelete).not.toHaveBeenCalled()
    const where = mocks.pendingFindFirst.mock.calls[0][0].where
    expect(where.AND[0]).toEqual({ id: "pc-1", vendorId: "vend-1" })
    expect(where.AND[1].status).toBe("draft")
  })

  it("falls back to legacy alert cleanup for pre-split proposals", async () => {
    mocks.pendingFindFirst.mockResolvedValue(null)
    mocks.alertFindFirst.mockResolvedValue({ id: "al-1" })

    await deleteProposal("al-1")

    expect(mocks.pendingDelete).not.toHaveBeenCalled()
    expect(mocks.alertDelete).toHaveBeenCalledWith({ where: { id: "al-1" } })
    const where = mocks.alertFindFirst.mock.calls[0][0].where
    expect(where.vendorId).toBe("vend-1")
    expect(where.metadata).toEqual({
      path: ["type"],
      equals: "vendor_proposal",
    })
  })

  it("throws when neither storage has the row", async () => {
    mocks.pendingFindFirst.mockResolvedValue(null)
    mocks.alertFindFirst.mockResolvedValue(null)

    await expect(deleteProposal("nope")).resolves.toEqual({ ok: false, error: "Proposal not found" })
    expect(mocks.pendingDelete).not.toHaveBeenCalled()
    expect(mocks.alertDelete).not.toHaveBeenCalled()
  })
})

describe("getVendorAlerts", () => {
  it("excludes legacy masquerade proposal rows from list AND counts", async () => {
    await getVendorAlerts({})

    const listWhere = mocks.alertFindMany.mock.calls[0][0].where
    expect(listWhere.AND).toEqual(
      expect.arrayContaining([excludeVendorProposalAlerts()]),
    )
    const groupWhere = mocks.alertGroupBy.mock.calls[0][0].where
    expect(groupWhere.AND).toEqual(
      expect.arrayContaining([excludeVendorProposalAlerts()]),
    )
    const countWhere = mocks.alertCount.mock.calls[0][0].where
    expect(countWhere.AND).toEqual(
      expect.arrayContaining([excludeVendorProposalAlerts()]),
    )
  })
})

const proposalRow = (id: string, vendorDivisionId: string | null) => ({
  id,
  vendorDivisionId,
  submittedAt: new Date("2026-06-02T00:00:00.000Z"),
  pricingData: { kind: "vendor_proposal", facilityIds: [], pricingItems: [], terms: {} },
})

describe("proposals for a restricted vendor user with no division", () => {
  beforeEach(() => mocks.divisionIds.mockResolvedValue([]))

  it("lists the org-wide (null-division) proposals, read-only", async () => {
    mocks.pendingFindMany.mockResolvedValue([proposalRow("pc-null", null)])
    const rows = await getVendorProposals()
    expect(mocks.pendingFindMany.mock.calls[0][0].where.AND[2]).toEqual({ vendorDivisionId: null })
    expect(rows.map((r) => [r.id, r.editable, r.sharedReadOnly])).toEqual([["pc-null", false, true]])
    expect(mocks.alertFindMany).not.toHaveBeenCalled()
  })

  it("opens an org-wide proposal's detail instead of 'Proposal not found'", async () => {
    mocks.pendingFindFirst.mockResolvedValue(proposalRow("pc-null", null))
    const detail = await getVendorProposalDetail("pc-null")
    expect(detail.id).toBe("pc-null")
    expect(detail.editable).toBe(false)
    expect(mocks.pendingFindFirst.mock.calls[0][0].where.AND[2]).toEqual({ vendorDivisionId: null })
  })

  it("refuses to create a proposal, with a message to get a division", async () => {
    const result = await createProposal({
      vendorId: "vend-1",
      facilityIds: [],
      pricingItems: [],
      terms: { contractLength: 12, startDate: "2026-06-01" },
    })
    expect(isActionFailure(result) ? result.error : "created").toMatch(/not a member of any division/)
    expect(mocks.pendingCreate).not.toHaveBeenCalled()
  })

  it("cannot delete an org-wide proposal", async () => {
    mocks.pendingFindFirst.mockResolvedValue(proposalRow("pc-null", null))
    await expect(deleteProposal("pc-null")).resolves.toEqual({ ok: false, error: SHARED_ARTIFACT_READ_ONLY })
    expect(mocks.pendingDelete).not.toHaveBeenCalled()
  })

  it("cannot save an opportunity onto an org-wide proposal", async () => {
    mocks.pendingFindFirst.mockResolvedValue(proposalRow("pc-null", null))
    const result = await updateProposalOpportunity({
      proposalId: "pc-null",
      scenario: {
        division: "Joint Replacement",
        facility: "Lighthouse Surgical Center",
        priceChangePct: 0,
        targetShare: 50,
        expectedVolumeGrowthPct: 0,
        winProbability: 0.5,
        incrementalRevenue: 0,
        currentRevenue: 0,
        targetRevenue: 0,
        opportunityScore: 50,
        savedAt: "2026-06-02T00:00:00.000Z",
      },
    })
    expect(result).toEqual({ ok: false, error: SHARED_ARTIFACT_READ_ONLY })
    expect(mocks.pendingUpdate).not.toHaveBeenCalled()
  })
})

describe("proposals for a restricted vendor user with a division", () => {
  beforeEach(() => mocks.divisionIds.mockResolvedValue(["div-1"]))

  it("sees its division's proposals and the org-wide ones; only its own are editable", async () => {
    mocks.pendingFindMany.mockResolvedValue([proposalRow("pc-div", "div-1"), proposalRow("pc-null", null)])
    const rows = await getVendorProposals()
    expect(mocks.pendingFindMany.mock.calls[0][0].where.AND[2]).toEqual({
      OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: ["div-1"] } }],
    })
    expect(rows.map((r) => [r.id, r.editable])).toEqual([
      ["pc-div", true],
      ["pc-null", false],
    ])
  })

  it("deletes its own division's proposal", async () => {
    mocks.pendingFindFirst.mockResolvedValue(proposalRow("pc-div", "div-1"))
    await deleteProposal("pc-div")
    expect(mocks.pendingDelete).toHaveBeenCalledWith({ where: { id: "pc-div" } })
  })
})
