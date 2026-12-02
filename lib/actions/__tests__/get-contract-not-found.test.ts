import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findUniqueOrThrow: vi.fn() },
    contractPeriod: {
      findFirst: vi.fn(async () => null),
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: 0 } })),
    },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
    },
  },
}))

import { prisma } from "@/lib/db"
const findUniqueOrThrow = prisma.contract.findUniqueOrThrow as ReturnType<
  typeof vi.fn
>

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: vi.fn((id: string, fid: string) => ({
    id,
    OR: [
      { facilityId: fid },
      { contractFacilities: { some: { facilityId: fid } } },
    ],
  })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

class FakePrismaKnownError extends Error {
  code: string
  constructor(message: string, code: string) {
    super(message)
    this.name = "PrismaClientKnownRequestError"
    this.code = code
  }
}

import { getContract } from "@/lib/actions/contracts/get-contract"

describe("getContract — cross-facility contract id (Charles R5.18)", () => {
  beforeEach(() => {
    findUniqueOrThrow.mockReset()
  })

  it("throws a P2025-coded error when the contract is not owned by the facility", async () => {
    findUniqueOrThrow.mockImplementation(async () => {
      throw new FakePrismaKnownError(
        "An operation failed because it depends on one or more records that were required but not found. No record was found for a query.",
        "P2025",
      )
    })

    await expect(getContract("bogus-contract-id")).rejects.toMatchObject({
      code: "P2025",
    })
  })

  it("throws a P2025-coded error when the contract id does not exist at all", async () => {
    findUniqueOrThrow.mockImplementation(async () => {
      throw new FakePrismaKnownError("No record was found for a query.", "P2025")
    })

    await expect(getContract("does-not-exist")).rejects.toHaveProperty(
      "code",
      "P2025",
    )
  })
})
