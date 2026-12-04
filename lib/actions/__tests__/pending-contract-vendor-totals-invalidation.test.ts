import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const mocks = vi.hoisted(() => ({
  pendingCreate: vi.fn(),
  pendingUpdate: vi.fn(),
  pendingDelete: vi.fn(),
  pendingFindFirst: vi.fn(),
  pendingFindUniqueOrThrow: vi.fn(),
  pendingUpdateMany: vi.fn(),
  invalidateVendorAnalytics: vi.fn(async (_vendorId: string) => {}),
  canAutoActivate: vi.fn(() => false),
  transaction: vi.fn(),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "ven-1", name: "Stryker" },
    user: { id: "vendor-user-1" },
    divisionIds: undefined,
  })),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    pendingContract: {
      create: mocks.pendingCreate,
      update: mocks.pendingUpdate,
      delete: mocks.pendingDelete,
      findFirst: mocks.pendingFindFirst,
      findUniqueOrThrow: mocks.pendingFindUniqueOrThrow,
      updateMany: mocks.pendingUpdateMany,
    },
    facility: { findUnique: vi.fn(async () => ({ name: "Lighthouse Surgical Center" })) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      (await mocks.transaction()) ??
      fn({
        $executeRaw: async () => 0,
        pendingContract: { update: mocks.pendingUpdate, findFirst: mocks.pendingFindFirst },
      }),
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(),
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "fac-user-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => {}) }))
vi.mock("@/lib/connections/operating-mode", () => ({
  resolveOperatingMode: vi.fn(async () => ({ mode: "one_way", source: "default" })),
  canAutoActivate: mocks.canAutoActivate,
}))
vi.mock("@/lib/actions/notifications", () => ({
  notifyFacilityOfPendingContract: vi.fn(async () => ({ sent: 0 })),
  notifyVendorOfPendingDecision: vi.fn(async () => ({ sent: 0 })),
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => {}),
  invalidateVendorAnalytics: mocks.invalidateVendorAnalytics,
  invalidateFacilityAnalytics: vi.fn(async () => {}),
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))

import {
  createPendingContract,
  deletePendingContract,
  rejectPendingContract,
  requestRevision,
  resubmitPendingContract,
  updatePendingContract,
  withdrawPendingContract,
} from "@/lib/actions/pending-contracts"

const SUBMITTED_AT = "2026-11-01T00:00:00.000Z"

function row(over: Record<string, unknown> = {}) {
  return {
    id: "pend-1",
    vendorId: "ven-1",
    vendorName: "Stryker",
    facilityId: "fac-1",
    facilityName: "Lighthouse Surgical Center",
    facility: { name: "Lighthouse Surgical Center" },
    contractName: "Ortho Rebate FY27",
    contractType: "usage",
    status: "submitted",
    submittedAt: new Date(SUBMITTED_AT),
    totalValue: 1000,
    capitalLineItems: null,
    amortizationShape: null,
    pricingData: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.canAutoActivate.mockReturnValue(false)
  mocks.transaction.mockResolvedValue(undefined)
  mocks.pendingCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    ...row(),
    ...data,
  }))
  mocks.pendingUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    ...row(),
    ...data,
  }))
  mocks.pendingDelete.mockResolvedValue(row())
  mocks.pendingFindFirst.mockResolvedValue(row({ status: "draft" }))
  mocks.pendingFindUniqueOrThrow.mockResolvedValue(row())
  mocks.pendingUpdateMany.mockResolvedValue({ count: 1 })
})

const invalidatedFor = () => mocks.invalidateVendorAnalytics.mock.calls.map((c) => c[0])

describe("submission writes refresh the cached vendor dashboard totals", () => {
  it("create", async () => {
    await createPendingContract({
      vendorId: "ven-1",
      vendorName: "Stryker",
      contractName: "Ortho Rebate FY27",
      contractType: "usage",
      facilityId: "fac-1",
    })
    expect(mocks.pendingCreate).toHaveBeenCalledOnce()
    expect(invalidatedFor()).toEqual(["ven-1"])
  })

  it("create whose auto-activation fails still refreshes the dashboard before throwing", async () => {
    mocks.canAutoActivate.mockReturnValue(true)
    mocks.transaction.mockRejectedValue(new Error("activation exploded"))
    await expect(
      createPendingContract({
        vendorId: "ven-1",
        vendorName: "Stryker",
        contractName: "Ortho Rebate FY27",
        contractType: "usage",
        facilityId: "fac-1",
      }),
    ).rejects.toThrow(/could not be activated automatically/)
    expect(mocks.pendingCreate).toHaveBeenCalledOnce()
    expect(invalidatedFor()).toEqual(["ven-1"])
  })

  it("update", async () => {
    await updatePendingContract("pend-1", { notes: "updated" })
    expect(mocks.pendingUpdate).toHaveBeenCalled()
    expect(invalidatedFor()).toEqual(["ven-1"])
  })

  it("resubmit", async () => {
    mocks.pendingFindUniqueOrThrow.mockResolvedValue(row({ status: "revision_requested" }))
    await resubmitPendingContract("pend-1")
    expect(invalidatedFor()).toEqual(["ven-1"])
  })

  it("withdraw", async () => {
    await withdrawPendingContract("pend-1")
    expect(invalidatedFor()).toEqual(["ven-1"])
  })

  it("delete", async () => {
    await deletePendingContract("pend-1")
    expect(invalidatedFor()).toEqual(["ven-1"])
  })

  it.each([
    ["reject", () => rejectPendingContract("pend-1", "", "no", SUBMITTED_AT)],
    ["request revision", () => requestRevision("pend-1", "", "fix", SUBMITTED_AT)],
  ])("%s, by the facility, refreshes the submitting vendor", async (_label, run) => {
    const res = await run()
    expect(res.ok).toBe(true)
    expect(invalidatedFor()).toEqual(["ven-1"])
  })

  it("a stale review decision changes nothing and refreshes nothing", async () => {
    mocks.pendingUpdateMany.mockResolvedValue({ count: 0 })
    const res = await rejectPendingContract("pend-1", "", "no", SUBMITTED_AT)
    expect(res.ok).toBe(false)
    expect(invalidatedFor()).toEqual([])
  })

  it("approval refreshes the vendor through materializePending", () => {
    const src = readFileSync(join(__dirname, "../pending-contracts.ts"), "utf8")
    const materialize = src.slice(src.indexOf("async function materializePending"))
    expect(materialize.slice(0, materialize.indexOf("\nexport async function"))).toContain(
      "await invalidateVendorAnalytics(pending.vendorId)",
    )
  })
})

describe("vendor submission mutations refresh the contracts hero and the dashboard in the browser", () => {
  it("every vendor-side submission mutation invalidates both query roots", () => {
    const hooks = readFileSync(join(__dirname, "../../../hooks/use-pending-contracts.ts"), "utf8")
    for (const name of ["useCreatePendingContract", "useWithdrawPendingContract", "useDeletePendingContract"]) {
      const body = hooks.slice(hooks.indexOf(`export function ${name}`))
      expect(body.slice(0, body.indexOf("\n}\n"))).toContain("VENDOR_SUBMISSION_TOTALS_KEYS")
    }
    expect(hooks).toMatch(/queryKeys\.vendorContracts\.all,\s*queryKeys\.vendorDashboard\.all/)
    const edit = readFileSync(
      join(__dirname, "../../../components/vendor/contracts/pending-contract-edit-client.tsx"),
      "utf8",
    )
    expect(edit).toContain("VENDOR_SUBMISSION_TOTALS_KEYS")
  })
})
