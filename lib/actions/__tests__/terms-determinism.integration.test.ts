import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const facilityIdRef = { current: "test-facility" }
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    user: { id: "test-user" },
    facility: { id: facilityIdRef.current },
  })),
}))

import { prisma } from "@/lib/db"
import { getContractTerms } from "@/lib/actions/contract-terms"

let hasDb = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL)
if (hasDb) {
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    hasDb = false
  }
}

describe.skipIf(!hasDb)("terms content determinism (Charles W2.B)", () => {
  let contractId: string
  let termId: string
  const seededItemNumbers: string[] = [
    "W2B-DET-ITEM-E",
    "W2B-DET-ITEM-A",
    "W2B-DET-ITEM-C",
    "W2B-DET-ITEM-B",
    "W2B-DET-ITEM-D",
  ]

  beforeAll(async () => {
    if (!hasDb) return
    const term = await prisma.contractTerm.findFirst({
      select: { id: true, contractId: true, contract: { select: { facilityId: true } } },
    })
    if (!term) {
      throw new Error(
        "[terms-determinism] no ContractTerm in DB — run the seed script first",
      )
    }
    contractId = term.contractId
    termId = term.id
    if (!term.contract.facilityId) {
      throw new Error("[terms-determinism] contract has no facilityId")
    }
    facilityIdRef.current = term.contract.facilityId

    await prisma.contractTermProduct.createMany({
      data: seededItemNumbers.map((vendorItemNo) => ({
        termId,
        vendorItemNo,
      })),
      skipDuplicates: true,
    })
  })

  afterAll(async () => {
    if (!hasDb || !termId) return
    await prisma.contractTermProduct.deleteMany({
      where: {
        termId,
        vendorItemNo: { in: seededItemNumbers },
      },
    })
    await prisma.$disconnect()
  })

  it("returns byte-identical content across two sequential calls", async () => {
    const first = await getContractTerms(contractId)
    const second = await getContractTerms(contractId)

    expect(second).toStrictEqual(first)
  })
})
