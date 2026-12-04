import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  createMock,
  updateMock,
  deleteMock,
  findUniqueOrThrowMock,
  findUniqueMock,
  findFirstMock,
  contractFacilityDeleteManyMock,
  contractFacilityCreateManyMock,
  recomputeMock,
  vendorCogRematchMock,
} = vi.hoisted(() => ({
  vendorCogRematchMock: vi.fn(),
  createMock: vi.fn(),
  updateMock: vi.fn(),
  deleteMock: vi.fn(),
  findUniqueOrThrowMock: vi.fn(),
  findUniqueMock: vi.fn(),
  findFirstMock: vi.fn().mockResolvedValue(null),
  contractFacilityDeleteManyMock: vi.fn(),
  contractFacilityCreateManyMock: vi.fn(),
  recomputeMock: vi.fn(),
}))

vi.mock("@/lib/contracts/health-system-facilities", () => ({
  assertFacilitiesInHealthSystem: vi.fn(async () => {}),
  assertFacilitiesLinkableByCaller: vi.fn(async () => {}),
}))
vi.mock("@/lib/db", () => {
  const prisma: Record<string, unknown> = {
    contract: {
      create: createMock,
      update: updateMock,
      delete: deleteMock,
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      updateManyAndReturn: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: findUniqueOrThrowMock,
      findUnique: findUniqueMock,
      findFirst: findFirstMock,
    },
    contractFacility: {
      deleteMany: contractFacilityDeleteManyMock,
      createMany: contractFacilityCreateManyMock,
    },
    contractProductCategory: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    contractAmortizationSchedule: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
  }
  prisma.$transaction = async (fn: unknown) =>
    typeof fn === "function"
      ? (fn as (tx: typeof prisma) => Promise<unknown>)(prisma)
      : Promise.all(fn as unknown[])
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-A" },
    user: { id: "u-1" },
  }),
}))

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: (...args: unknown[]) => recomputeMock(...args),
}))

vi.mock("@/lib/cog/vendor-cog-recompute", () => ({
  rematchVendorCogForVendors: (...args: unknown[]) => vendorCogRematchMock(...args),
}))

vi.mock("@/lib/actions/contracts/scoring", () => ({
  recomputeContractScore: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(v: T) => v,
}))

vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { createContract } from "@/lib/actions/contracts/create"
import { updateContract, updateContractSafe } from "@/lib/actions/contracts/update"
import { deleteContract } from "@/lib/actions/contracts/delete"
import { assertFacilitiesLinkableByCaller } from "@/lib/contracts/health-system-facilities"

beforeEach(() => {
  vi.clearAllMocks()
  vendorCogRematchMock.mockResolvedValue([])
  recomputeMock.mockResolvedValue({
    total: 0,
    updated: 0,
    onContract: 0,
    priceVariance: 0,
    offContract: 0,
    outOfScope: 0,
    unknownVendor: 0,
  })
})

const baseCreateInput = {
  name: "Arthrex Multi-Facility",
  vendorId: "v-arthrex",
  categoryIds: [],
  contractType: "usage" as const,
  status: "active" as const,
  effectiveDate: "2026-01-01",
  expirationDate: "2027-01-01",
  autoRenewal: false,
  terminationNoticeDays: 30,
  totalValue: 100000,
  annualValue: 100000,
  performancePeriod: "annual" as const,
  rebatePayPeriod: "quarterly" as const,
  isMultiFacility: true,
  facilityIds: [],
  additionalFacilityIds: ["fac-B", "fac-C"],
}

function pairKey(call: unknown[]): string {
  const arg = call[1] as { vendorId: string; facilityId: string }
  return `${arg.vendorId}|${arg.facilityId}`
}

describe("createContract — multi-facility recompute (W2.A.1 H-B)", () => {
  it("calls recompute for session facility + every additionalFacilityIds entry", async () => {
    createMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      facilityId: "fac-A",
      contractFacilities: [],
    })

    await createContract(baseCreateInput)

    const invokedPairs = new Set(
      recomputeMock.mock.calls.map((call) => pairKey(call as unknown[])),
    )
    expect(invokedPairs).toEqual(
      new Set([
        "v-arthrex|fac-A",
        "v-arthrex|fac-B",
        "v-arthrex|fac-C",
      ]),
    )
    expect(recomputeMock.mock.calls.length).toBe(invokedPairs.size)
  })
})

describe("updateContract — multi-facility recompute (W2.A.1 H-B)", () => {
  it("calls recompute for every facility the contract touches (own + join-table)", async () => {
    findUniqueOrThrowMock.mockResolvedValue({ id: "c-1" })
    updateMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      facilityId: "fac-A",
      contractFacilities: [{ facilityId: "fac-B" }, { facilityId: "fac-C" }],
    })
    findUniqueMock.mockResolvedValue({
      facilityId: "fac-A",
      contractFacilities: [{ facilityId: "fac-B" }, { facilityId: "fac-C" }],
    })

    await updateContract("c-1", {
      name: "Renamed",
    })

    const invokedPairs = new Set(
      recomputeMock.mock.calls.map((call) => pairKey(call as unknown[])),
    )
    expect(invokedPairs).toEqual(
      new Set([
        "v-arthrex|fac-A",
        "v-arthrex|fac-B",
        "v-arthrex|fac-C",
      ]),
    )
    expect(recomputeMock.mock.calls.length).toBe(invokedPairs.size)
  })

  it("de-dupes when own-facility is also in the join-table", async () => {
    findUniqueOrThrowMock.mockResolvedValue({ id: "c-1" })
    updateMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      facilityId: "fac-A",
      contractFacilities: [{ facilityId: "fac-A" }, { facilityId: "fac-B" }],
    })
    findUniqueMock.mockResolvedValue({
      facilityId: "fac-A",
      contractFacilities: [{ facilityId: "fac-A" }, { facilityId: "fac-B" }],
    })

    await updateContract("c-1", { name: "Renamed" })

    const invokedPairs = new Set(
      recomputeMock.mock.calls.map((call) => pairKey(call as unknown[])),
    )
    expect(invokedPairs).toEqual(
      new Set(["v-arthrex|fac-A", "v-arthrex|fac-B"]),
    )
    expect(recomputeMock.mock.calls.length).toBe(2)
  })
})

describe("create and update re-match vendor COG like delete", () => {
  it("createContract re-matches the vendor COG of the contract's vendors and returns a failure", async () => {
    createMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      facilityId: "fac-A",
      contractFacilities: [],
    })
    vendorCogRematchMock.mockResolvedValue([
      { step: "vendor-cog-rematch (vendor v-arthrex)", reason: "timeout" },
    ])

    const result = await createContract(baseCreateInput)

    expect(vendorCogRematchMock).toHaveBeenCalledTimes(1)
    const [vendorIds, context] = vendorCogRematchMock.mock.calls[0] as [Iterable<string>, unknown]
    expect([...vendorIds]).toEqual(["v-arthrex"])
    expect(context).toEqual({ action: "createContract", contractId: "c-1" })
    expect(result.recomputeFailures).toContainEqual({
      step: "vendor-cog-rematch (vendor v-arthrex)",
      reason: "timeout",
    })
  })

  it("updateContract re-matches vendor COG when an accrual-relevant field changed", async () => {
    findUniqueOrThrowMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      additionalVendorIds: [],
      facilityId: "fac-A",
      contractFacilities: [],
    })
    updateMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      additionalVendorIds: [],
      facilityId: "fac-A",
      contractFacilities: [],
    })
    findUniqueMock.mockResolvedValue(null)

    await updateContract("c-1", { name: "Renamed" })

    expect(vendorCogRematchMock).toHaveBeenCalledTimes(1)
    const [vendorIds, context] = vendorCogRematchMock.mock.calls[0] as [Iterable<string>, unknown]
    expect([...vendorIds]).toEqual(["v-arthrex"])
    expect(context).toEqual({ action: "updateContract", contractId: "c-1" })
  })
})

describe("deleteContract — multi-facility recompute (W2.A.1 H-B)", () => {
  it("calls recompute for every facility the deleted contract touched", async () => {
    findUniqueOrThrowMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      facilityId: "fac-A",
      contractFacilities: [{ facilityId: "fac-B" }, { facilityId: "fac-C" }],
    })
    deleteMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-arthrex",
      facilityId: "fac-A",
    })

    await deleteContract("c-1")

    const invokedPairs = new Set(
      recomputeMock.mock.calls.map((call) => pairKey(call as unknown[])),
    )
    expect(invokedPairs).toEqual(
      new Set([
        "v-arthrex|fac-A",
        "v-arthrex|fac-B",
        "v-arthrex|fac-C",
      ]),
    )
    expect(recomputeMock.mock.calls.length).toBe(invokedPairs.size)
  })
})

describe("contract facility links go through the caller-assignment gate", () => {
  it("createContract checks every requested facility and writes nothing when one is not assigned", async () => {
    vi.mocked(assertFacilitiesLinkableByCaller).mockRejectedValueOnce(
      new Error("A contract can only be shared with facilities you are assigned to"),
    )
    await expect(createContract(baseCreateInput)).rejects.toThrow(/assigned to/)
    expect(vi.mocked(assertFacilitiesLinkableByCaller).mock.calls[0][1]).toEqual(["fac-B", "fac-C"])
    expect(createMock).not.toHaveBeenCalled()
  })

  it("updateContract passes the contract's existing links so they are left alone", async () => {
    findUniqueOrThrowMock.mockResolvedValue({
      id: "c-1",
      facilityId: "fac-A",
      contractFacilities: [{ facilityId: "fac-Z" }],
    })
    vi.mocked(assertFacilitiesLinkableByCaller).mockRejectedValueOnce(
      new Error("A contract can only be shared with facilities you are assigned to"),
    )
    await expect(
      updateContract("c-1", { additionalFacilityIds: ["fac-Q"] }),
    ).rejects.toThrow(/assigned to/)
    const [, requested, alreadyLinked] = vi.mocked(assertFacilitiesLinkableByCaller).mock.calls[0]
    expect(requested).toEqual(["fac-Q"])
    expect(alreadyLinked).toEqual(["fac-A", "fac-Z"])
    expect(updateMock).not.toHaveBeenCalled()
    expect(contractFacilityCreateManyMock).not.toHaveBeenCalled()
  })
  it("updateContractSafe returns the link rejection as a result instead of throwing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    findUniqueOrThrowMock.mockResolvedValue({
      id: "c-1",
      facilityId: "fac-A",
      contractFacilities: [],
    })
    vi.mocked(assertFacilitiesLinkableByCaller).mockRejectedValueOnce(
      new Error("A contract can only be shared with facilities you are assigned to"),
    )
    const result = await updateContractSafe("c-1", { additionalFacilityIds: ["fac-Q"] })
    expect(result).toEqual({
      ok: false,
      error: "A contract can only be shared with facilities you are assigned to",
    })
    expect(updateMock).not.toHaveBeenCalled()
    expect(contractFacilityCreateManyMock).not.toHaveBeenCalled()
  })

  it("updateContractSafe maps a Prisma error to a generic message and logs the full error with ids", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const prismaError = Object.assign(
      new Error("Invalid `prisma.contract.findUniqueOrThrow()` invocation: column \"secret\" does not exist"),
      { name: "PrismaClientKnownRequestError", code: "P2022" },
    )
    findUniqueOrThrowMock.mockRejectedValueOnce(prismaError)
    const result = await updateContractSafe("c-1", { name: "Renamed" })
    expect(result).toEqual({
      ok: false,
      error: "updateContract failed: database error (P2022)",
      code: "P2022",
    })
    expect(JSON.stringify(result)).not.toContain("secret")
    expect(spy).toHaveBeenCalledWith("[updateContractSafe]", prismaError, {
      contractId: "c-1",
      facilityId: "fac-A",
    })
  })

  it("updateContractSafe passes a validation error through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await updateContractSafe("c-1", { name: 42 as unknown as string })
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error("expected failure")
    expect(result.error).toMatch(/^name: /)
  })
})
