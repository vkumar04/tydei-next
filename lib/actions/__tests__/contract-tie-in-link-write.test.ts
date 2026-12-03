import { describe, it, expect, vi, beforeEach } from "vitest"

type Target = { id: string; vendorId: string; contractType: string; facilityId: string }

const { createMock, updateMock, findFirstMock, findUniqueOrThrowMock, targets } = vi.hoisted(() => ({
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
    },
    contractFacility: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    contractProductCategory: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    contractAmortizationSchedule: { deleteMany: vi.fn() },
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

import { createContract } from "@/lib/actions/contracts/create"
import { idempotencyResetForTests } from "@/lib/idempotency"
import {
  TIE_IN_LINK_NOT_FOUND_MESSAGE,
  TIE_IN_LINK_OTHER_VENDOR_MESSAGE,
  TIE_IN_LINK_WRONG_TYPE_MESSAGE,
} from "@/lib/contracts/tie-in-capital-link"

function linkLookup(where: { AND?: unknown[] }): Target | null {
  if (!Array.isArray(where.AND)) return null
  const idClause = where.AND[0] as { id: string }
  const scope = where.AND[1] as { OR: [{ facilityId: string }] }
  const target = targets.get(idClause.id)
  if (!target || target.facilityId !== scope.OR[0].facilityId) return null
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
  findFirstMock.mockImplementation(async ({ where }: { where: { AND?: unknown[] } }) => linkLookup(where))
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

describe("updateContract tie-in capital link", () => {
  beforeEach(() => {
    findUniqueOrThrowMock.mockImplementation(async ({ select }: { select: Record<string, unknown> }) =>
      "tieInCapitalContractId" in select
        ? { vendorId: "v-a", tieInCapitalContractId: "cap-a" }
        : {
            id: "c-1",
            facilityId: "fac-1",
            status: "active",
            expirationDate: new Date("2027-01-01"),
            productCategoryId: null,
            contractFacilities: [],
            contractCategories: [],
          },
    )
    updateMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "c-1",
      vendorId: "v-a",
      ...data,
    }))
  })

  it("sets a valid link", async () => {
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await updateContract("c-1", { tieInCapitalContractId: "cap-a" }).catch(() => undefined)
    expect(updateMock.mock.calls[0]?.[0].data.tieInCapitalContractId).toBe("cap-a")
  })

  it.each([
    ["another facility's contract", { tieInCapitalContractId: "cap-other-fac" }, TIE_IN_LINK_NOT_FOUND_MESSAGE],
    ["another vendor's contract", { tieInCapitalContractId: "cap-b" }, TIE_IN_LINK_OTHER_VENDOR_MESSAGE],
    ["a contract that is not capital", { tieInCapitalContractId: "usage-a" }, TIE_IN_LINK_WRONG_TYPE_MESSAGE],
    ["a vendor change that strands the stored link", { vendorId: "v-b" }, TIE_IN_LINK_OTHER_VENDOR_MESSAGE],
  ])("refuses %s and writes nothing", async (_label, patch, message) => {
    const { updateContract } = await import("@/lib/actions/contracts/update")
    await expect(updateContract("c-1", patch)).rejects.toThrow(message)
    expect(updateMock).not.toHaveBeenCalled()
  })
})
