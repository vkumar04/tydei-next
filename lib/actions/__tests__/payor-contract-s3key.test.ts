import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  createMock,
  deleteMock,
  findUniqueOrThrowMock,
  countMock,
  deleteObjectMock,
  caseUpdateManyMock,
  queryRawMock,
  order,
} = vi.hoisted(() => ({
    queryRawMock: vi.fn(),
    order: { calls: [] as string[], inTransaction: false },
    caseUpdateManyMock: vi.fn(),
    createMock: vi.fn(),
    deleteMock: vi.fn(),
    findUniqueOrThrowMock: vi.fn(),
    countMock: vi.fn(),
    deleteObjectMock: vi.fn(),
  }))

vi.mock("@/lib/db", () => {
  const client = {
    payorContract: {
      create: createMock,
      delete: deleteMock,
      findUniqueOrThrow: findUniqueOrThrowMock,
      count: countMock,
      findMany: vi.fn(async () => []),
    },
    case: { updateMany: caseUpdateManyMock },
    $queryRaw: queryRawMock,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      order.inTransaction = true
      try {
        return await fn(client)
      } finally {
        order.inTransaction = false
      }
    },
  }
  return { prisma: client }
})
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn() }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
vi.mock("@/lib/storage", () => ({ deleteFile: deleteObjectMock }))

import {
  createFacilityPayorContract,
  deleteFacilityPayorContract,
} from "@/lib/actions/facility-payor-contracts"

const BASE = {
  payorName: "Anthem",
  payorType: "commercial" as const,
  facilityId: "fac-1",
  effectiveDate: "2026-01-01",
  expirationDate: "2026-12-31",
  status: "active",
  cptRates: [],
  grouperRates: [],
  implantPassthrough: true,
  implantMarkup: 0,
}

beforeEach(() => {
  vi.clearAllMocks()
  createMock.mockResolvedValue({ id: "pc-1" })
  findUniqueOrThrowMock.mockResolvedValue({ s3Key: null })
  countMock.mockResolvedValue(0)
  order.calls = []
  queryRawMock.mockImplementation(async () => {
    order.calls.push(`lock:${order.inTransaction}`)
    return []
  })
  caseUpdateManyMock.mockImplementation(async () => {
    order.calls.push(`unlink:${order.inTransaction}`)
    return { count: 1 }
  })
  deleteMock.mockImplementation(async () => {
    order.calls.push(`delete:${order.inTransaction}`)
    return { id: "pc-1" }
  })
})

describe("createFacilityPayorContract s3Key", () => {
  it("persists a caller-minted archive key + fileName", async () => {
    await createFacilityPayorContract({
      ...BASE,
      fileName: "anthem-asc.pdf",
      s3Key: "payor-contracts/u-1/1785-ab12cd34-anthem-asc.pdf",
    })
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fileName: "anthem-asc.pdf",
          s3Key: "payor-contracts/u-1/1785-ab12cd34-anthem-asc.pdf",
        }),
      }),
    )
  })

  it("rejects a key another tenant minted", async () => {
    await expect(
      createFacilityPayorContract({
        ...BASE,
        s3Key: "payor-contracts/other-user/1785-ab12cd34-x.pdf",
      }),
    ).rejects.toThrow(/not uploaded by this account/)
    expect(createMock).not.toHaveBeenCalled()
  })

  it("rejects an absolute URL as s3Key", async () => {
    await expect(
      createFacilityPayorContract({
        ...BASE,
        s3Key: "https://evil.example/x.pdf",
      }),
    ).rejects.toThrow()
    expect(createMock).not.toHaveBeenCalled()
  })
})

describe("deleteFacilityPayorContract case links", () => {
  it("clears the link and its source on the facility's cases before deleting, in one transaction", async () => {
    await deleteFacilityPayorContract("pc-1")
    expect(caseUpdateManyMock).toHaveBeenCalledWith({
      where: { payorContractId: "pc-1", facilityId: "fac-1" },
      data: { payorContractId: null, payorLinkSource: null },
    })
    expect(order.calls).toEqual(["lock:true", "unlink:true", "delete:true"])
    expect(queryRawMock.mock.calls[0]!.slice(1)).toEqual(["pc-1", "fac-1"])
  })

  it("touches no case when the contract is not the caller's", async () => {
    findUniqueOrThrowMock.mockRejectedValue(new Error("No PayorContract found"))
    await expect(deleteFacilityPayorContract("pc-other")).rejects.toThrow()
    expect(caseUpdateManyMock).not.toHaveBeenCalled()
    expect(deleteMock).not.toHaveBeenCalled()
  })
})

describe("deleteFacilityPayorContract cleanup", () => {
  it("deletes the archived object when the row was its last reference", async () => {
    findUniqueOrThrowMock.mockResolvedValue({
      s3Key: "payor-contracts/u-1/1785-ab12cd34-anthem.pdf",
    })
    await deleteFacilityPayorContract("pc-1")
    expect(deleteMock).toHaveBeenCalled()
    expect(deleteObjectMock).toHaveBeenCalledWith(
      "payor-contracts/u-1/1785-ab12cd34-anthem.pdf",
    )
  })

  it("keeps the object when another row still references the key", async () => {
    findUniqueOrThrowMock.mockResolvedValue({
      s3Key: "payor-contracts/u-1/1785-ab12cd34-shared.pdf",
    })
    countMock.mockResolvedValue(1)
    await deleteFacilityPayorContract("pc-1")
    expect(deleteObjectMock).not.toHaveBeenCalled()
  })

  it("row delete succeeds even when S3 cleanup fails", async () => {
    findUniqueOrThrowMock.mockResolvedValue({
      s3Key: "payor-contracts/u-1/1785-ab12cd34-anthem.pdf",
    })
    deleteObjectMock.mockRejectedValue(new Error("bucket unavailable"))
    await expect(deleteFacilityPayorContract("pc-1")).resolves.toBeUndefined()
    expect(deleteMock).toHaveBeenCalled()
  })
})
