import { describe, it, expect, vi, beforeEach } from "vitest"

type Target = { id: string; vendorId: string; contractType: string; facilityId: string }

const {
  createMock,
  updateMock,
  findFirstMock,
  findUniqueOrThrowMock,
  findUniqueMock,
  executeRawMock,
  linkedMock,
  unlinkMock,
  calls,
  targets,
} = vi.hoisted(() => ({
  executeRawMock: vi.fn(),
  linkedMock: vi.fn(),
  unlinkMock: vi.fn(),
  calls: [] as string[],
  findUniqueMock: vi.fn(),
  createMock: vi.fn(),
  updateMock: vi.fn(),
  findFirstMock: vi.fn(),
  findUniqueOrThrowMock: vi.fn(),
  targets: new Map<string, { id: string; vendorId: string; contractType: string; facilityId: string }>(),
}))

vi.mock("@/lib/db", () => {
  const prisma: Record<string, unknown> = {
    contract: {
      create: createMock,
      update: updateMock,
      findFirst: findFirstMock,
      findUniqueOrThrow: findUniqueOrThrowMock,
      findUnique: findUniqueMock,
      updateManyAndReturn: unlinkMock,
      findMany: linkedMock,
    },
    $executeRaw: executeRawMock,
    contractFacility: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    contractProductCategory: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    contractAmortizationSchedule: { deleteMany: vi.fn() },
    vendorRenewalStageOverride: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  }
  prisma.$transaction = async (fn: unknown) =>
    typeof fn === "function"
      ? (fn as (tx: typeof prisma) => Promise<unknown>)(prisma)
      : Promise.all(fn as unknown[])
  return { prisma }
})
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn() }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
vi.mock("@/lib/cog/recompute", () => ({ recomputeMatchStatusesForVendor: vi.fn() }))
vi.mock("@/lib/actions/contracts/scoring", () => ({ recomputeContractScore: vi.fn() }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(),
  invalidateFacilitiesAnalytics: vi.fn(),
  invalidateVendorAnalytics: vi.fn(),
}))

import { createContract } from "@/lib/actions/contracts/create"
import { logAudit } from "@/lib/audit"
import { invalidateContractAnalytics } from "@/lib/actions/analytics/_cache"
import { idempotencyResetForTests } from "@/lib/idempotency"
import {
  TIE_IN_LINK_NOT_FOUND_MESSAGE,
  TIE_IN_LINK_OTHER_VENDOR_MESSAGE,
  TIE_IN_LINK_OWNER_MESSAGE,
  TIE_IN_LINK_WRONG_TYPE_MESSAGE,
} from "@/lib/contracts/tie-in-capital-link"

function linkLookup(where: { id?: unknown; facilityId?: unknown }): Target | null {
  if (typeof where.id !== "string" || typeof where.facilityId !== "string") return null
  const target = targets.get(where.id)
  if (!target || target.facilityId !== where.facilityId) return null
  return target
}

const input = (tieInCapitalContractId: string) => ({
  name: "Tie-in",
  vendorId: "v-a",
  categoryIds: [],
  contractType: "tie_in" as const,
  status: "active" as const,
  effectiveDate: "2026-01-01",
  expirationDate: "2027-01-01",
  autoRenewal: false,
  terminationNoticeDays: 30,
  totalValue: 1000,
  annualValue: 1000,
  performancePeriod: "annual" as const,
  rebatePayPeriod: "quarterly" as const,
  isMultiFacility: false,
  facilityIds: [],
  tieInCapitalContractId,
})

beforeEach(() => {
  vi.clearAllMocks()
  idempotencyResetForTests()
  targets.clear()
  targets.set("cap-a", { id: "cap-a", vendorId: "v-a", contractType: "capital", facilityId: "fac-1" })
  targets.set("cap-other-fac", { id: "cap-other-fac", vendorId: "v-a", contractType: "capital", facilityId: "fac-2" })
  targets.set("cap-b", { id: "cap-b", vendorId: "v-b", contractType: "capital", facilityId: "fac-1" })
  targets.set("usage-a", { id: "usage-a", vendorId: "v-a", contractType: "usage", facilityId: "fac-1" })
  calls.length = 0
  findFirstMock.mockImplementation(async ({ where }: { where: { id?: unknown; facilityId?: unknown } }) => {
    calls.push("check")
    return linkLookup(where)
  })
  executeRawMock.mockImplementation(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    calls.push(`lock:${/FOR SHARE/.test(sql.join("?")) ? "share" : "update"}:${String(values[0])}`)
    return 1
  })
  unlinkMock.mockImplementation(async () => {
    calls.push("unlink")
    return []
  })
  linkedMock.mockImplementation(async () => {
    calls.push("find-linked")
    return []
  })
  createMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: "c-new",
    facilityId: "fac-1",
    vendorId: "v-a",
    ...data,
  }))
  findUniqueOrThrowMock.mockResolvedValue({ id: "c-new" })
})

describe("createContract tie-in capital link", () => {
  it("stores a capital contract of the same vendor at the caller's facility", async () => {
    await createContract(input("cap-a"))
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0]![0].data.tieInCapitalContractId).toBe("cap-a")
    const lock = calls.indexOf("lock:share:cap-a")
    expect(lock).toBeGreaterThan(0)
    expect(calls.slice(0, lock)).toContain("check")
    expect(calls[lock + 1]).toBe("check")
  })

  it("refuses the create when the target was retyped before the write", async () => {
    executeRawMock.mockImplementationOnce(async () => {
      targets.set("cap-a", { id: "cap-a", vendorId: "v-a", contractType: "usage", facilityId: "fac-1" })
      return 1
    })
    await expect(createContract(input("cap-a"))).rejects.toThrow(TIE_IN_LINK_WRONG_TYPE_MESSAGE)
    expect(createMock).not.toHaveBeenCalled()
  })

  it.each([
    ["another facility's contract", "cap-other-fac", TIE_IN_LINK_NOT_FOUND_MESSAGE],
    ["another vendor's contract", "cap-b", TIE_IN_LINK_OTHER_VENDOR_MESSAGE],
    ["a contract that is not capital", "usage-a", TIE_IN_LINK_WRONG_TYPE_MESSAGE],
  ])("refuses %s and writes nothing", async (_label, target, message) => {
    await expect(createContract(input(target))).rejects.toThrow(message)
    expect(createMock).not.toHaveBeenCalled()
  })
})

const existingSnapshot = {
  id: "c-1",
  facilityId: "fac-1",
  status: "active",
  expirationDate: new Date("2027-01-01"),
  productCategoryId: null,
  contractFacilities: [],
  contractCategories: [],
}

describe("updateContract tie-in capital link", () => {
  let storedLink: { vendorId: string; facilityId: string | null; tieInCapitalContractId: string | null }
  beforeEach(() => {
    storedLink = { vendorId: "v-a", facilityId: "fac-1", tieInCapitalContractId: "cap-a" }
    findUniqueOrThrowMock.mockImplementation(async ({ select }: { select: Record<string, unknown> }) =>
      "tieInCapitalContractId" in select ? storedLink : existingSnapshot,
    )
    findUniqueMock.mockResolvedValue(existingSnapshot)
    updateMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      calls.push("update")
      return { id: "c-1", vendorId: "v-a", ...data }
    })
  })

  it("sets a valid link", async () => {
    storedLink.tieInCapitalContractId = null
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await updateContract("c-1", { tieInCapitalContractId: "cap-a" }).catch(() => undefined)
    expect(updateMock.mock.calls[0]?.[0].data.tieInCapitalContractId).toBe("cap-a")
  })

  it.each([
    ["another facility's contract", { tieInCapitalContractId: "cap-other-fac" }, TIE_IN_LINK_NOT_FOUND_MESSAGE],
    ["another vendor's contract", { tieInCapitalContractId: "cap-b" }, TIE_IN_LINK_OTHER_VENDOR_MESSAGE],
    ["a contract that is not capital", { tieInCapitalContractId: "usage-a" }, TIE_IN_LINK_WRONG_TYPE_MESSAGE],
  ])("refuses %s and writes nothing", async (_label, patch, message) => {
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await expect(updateContract("c-1", patch)).rejects.toThrow(message)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("refuses a new link on a contract another facility owns", async () => {
    storedLink = { vendorId: "v-a", facilityId: "fac-9", tieInCapitalContractId: null }
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await expect(updateContract("c-1", { tieInCapitalContractId: "cap-a" })).rejects.toThrow(
      TIE_IN_LINK_OWNER_MESSAGE,
    )
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("does not re-check a stored link when neither the link nor the vendor changes", async () => {
    storedLink.tieInCapitalContractId = "cap-b"
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await updateContract("c-1", { vendorId: "v-a", tieInCapitalContractId: "cap-b", name: "Renamed" })
    expect(findFirstMock).not.toHaveBeenCalled()
    expect(updateMock).toHaveBeenCalledTimes(1)
    expect("tieInCapitalContractId" in updateMock.mock.calls[0]![0].data).toBe(false)
  })

  it("clears a link without checking it", async () => {
    storedLink.tieInCapitalContractId = "cap-b"
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await updateContract("c-1", { tieInCapitalContractId: null })
    expect(findFirstMock).not.toHaveBeenCalled()
    expect(updateMock.mock.calls[0]![0].data.tieInCapitalContractId).toBeNull()
  })

  it("keeps a stored link that is still valid after a vendor change", async () => {
    targets.set("cap-a", { id: "cap-a", vendorId: "v-b", contractType: "capital", facilityId: "fac-1" })
    const { updateContract } = await import("@/lib/actions/contracts/update")
    const result = await updateContract("c-1", { vendorId: "v-b" })
    expect("tieInCapitalContractId" in updateMock.mock.calls[0]![0].data).toBe(false)
    expect(result.tieInCapitalLinkCleared).toBe(false)
  })

  it("clears, and reports, a stored link that a vendor change strands instead of refusing the save", async () => {
    const { updateContract } = await import("@/lib/actions/contracts/update")
    const result = await updateContract("c-1", { vendorId: "v-b" })
    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(updateMock.mock.calls[0]![0].data.tieInCapitalContractId).toBeNull()
    expect(result.tieInCapitalLinkCleared).toBe(true)
    expect(vi.mocked(logAudit).mock.calls[0]![0].metadata).toMatchObject({
      tieInCapitalLinkCleared: { from: "cap-a", to: null, reason: "vendor_changed" },
    })
  })

  it("audits an explicit clear with the link it removed", async () => {
    storedLink.tieInCapitalContractId = "cap-b"
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await updateContract("c-1", { tieInCapitalContractId: null })
    expect(vi.mocked(logAudit).mock.calls[0]![0].metadata).toMatchObject({
      updatedFields: ["tieInCapitalContractId"],
      tieInCapitalLinkCleared: { from: "cap-b", to: null, reason: "cleared" },
    })
  })

  it("audits a new link with the previous one", async () => {
    storedLink.tieInCapitalContractId = null
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await updateContract("c-1", { tieInCapitalContractId: "cap-a" })
    expect(vi.mocked(logAudit).mock.calls[0]![0].metadata).toMatchObject({
      tieInCapitalLinkChanged: { from: null, to: "cap-a" },
    })
  })

  it("locks its own row and the target in id order, then re-checks the link inside the write transaction", async () => {
    storedLink.tieInCapitalContractId = null
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await updateContract("c-1", { tieInCapitalContractId: "cap-a" })
    expect(calls).toEqual([
      "check",
      "lock:update:c-1",
      "lock:share:cap-a",
      "lock:share:cap-a",
      "check",
      "update",
    ])
  })

  it("re-reads its own vendor under the lock, so a vendor change committed meanwhile is refused", async () => {
    storedLink.tieInCapitalContractId = null
    let reads = 0
    findUniqueOrThrowMock.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => {
      if (!("tieInCapitalContractId" in select)) return existingSnapshot
      reads += 1
      return reads === 1 ? storedLink : { ...storedLink, vendorId: "v-b" }
    })
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await expect(updateContract("c-1", { tieInCapitalContractId: "cap-a" })).rejects.toThrow(
      TIE_IN_LINK_OTHER_VENDOR_MESSAGE,
    )
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("refuses the save when the target stopped being a capital contract before the write", async () => {
    storedLink.tieInCapitalContractId = null
    executeRawMock.mockImplementationOnce(async () => {
      targets.set("cap-a", { id: "cap-a", vendorId: "v-a", contractType: "usage", facilityId: "fac-1" })
      return 1
    })
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await expect(updateContract("c-1", { tieInCapitalContractId: "cap-a" })).rejects.toThrow(
      TIE_IN_LINK_WRONG_TYPE_MESSAGE,
    )
    expect(updateMock).not.toHaveBeenCalled()
  })
})

describe("updateContract on a capital contract with incoming tie-in links", () => {
  const capitalSnapshot = {
    ...existingSnapshot,
    id: "cap-a",
    vendorId: "v-a",
    contractType: "capital",
  }
  beforeEach(() => {
    findUniqueOrThrowMock.mockImplementation(async ({ select }: { select: Record<string, unknown> }) =>
      "tieInCapitalContractId" in select
        ? { vendorId: "v-a", facilityId: "fac-1", tieInCapitalContractId: null }
        : capitalSnapshot,
    )
    findUniqueMock.mockResolvedValue(capitalSnapshot)
    updateMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      calls.push("update")
      return { id: "cap-a", vendorId: "v-a", facilityId: "fac-1", ...data }
    })
    unlinkMock.mockImplementation(async () => {
      calls.push("unlink")
      return [{ id: "tie-1" }, { id: "tie-2" }]
    })
    linkedMock.mockImplementation(async () => {
      calls.push("find-linked")
      return [{ id: "tie-1" }]
    })
  })

  it.each([
    ["its vendor changes", { vendorId: "v-b" }, "capital_vendor_changed"],
    ["its type changes away from capital", { contractType: "usage" as const }, "capital_type_changed"],
  ])("unlinks every incoming link in the same transaction when %s", async (_label, patch, reason) => {
    const { updateContract } = await import("@/lib/actions/contracts/update")
    const result = await updateContract("cap-a", patch)
    expect(calls).toEqual(["find-linked", "lock:update:cap-a", "lock:update:tie-1", "unlink", "update"])
    expect(unlinkMock).toHaveBeenCalledWith({
      where: { tieInCapitalContractId: "cap-a" },
      data: { tieInCapitalContractId: null },
      select: { id: true },
    })
    expect(result.tieInLinksUnlinked).toBe(2)
    expect(vi.mocked(logAudit).mock.calls[0]![0].metadata).toMatchObject({
      incomingTieInLinksCleared: { count: 2, contractIds: ["tie-1", "tie-2"], reason },
    })
    const invalidated = vi.mocked(invalidateContractAnalytics).mock.calls.map((c) => c[0])
    expect(invalidated).toEqual(expect.arrayContaining(["cap-a", "tie-1", "tie-2"]))
  })

  it.each([
    ["a rename", { name: "Renamed" }],
    ["the same vendor and type", { vendorId: "v-a", contractType: "capital" as const }],
  ])("leaves incoming links alone on %s", async (_label, patch) => {
    const { updateContract } = await import("@/lib/actions/contracts/update")
    const result = await updateContract("cap-a", patch)
    expect(unlinkMock).not.toHaveBeenCalled()
    expect(executeRawMock).not.toHaveBeenCalled()
    expect(result.tieInLinksUnlinked).toBe(0)
    expect(vi.mocked(logAudit).mock.calls[0]![0].metadata).not.toHaveProperty("incomingTieInLinksCleared")
  })

  it("does not look for incoming links when a non-capital contract changes vendor", async () => {
    const usage = { ...capitalSnapshot, contractType: "usage" }
    findUniqueOrThrowMock.mockImplementation(async ({ select }: { select: Record<string, unknown> }) =>
      "tieInCapitalContractId" in select
        ? { vendorId: "v-a", facilityId: "fac-1", tieInCapitalContractId: null }
        : usage,
    )
    const { updateContract } = await import("@/lib/actions/contracts/update")
    const result = await updateContract("cap-a", { vendorId: "v-b" })
    expect(unlinkMock).not.toHaveBeenCalled()
    expect(result.tieInLinksUnlinked).toBe(0)
  })
})
