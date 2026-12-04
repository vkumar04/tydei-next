import { describe, expect, it, vi } from "vitest"

const facilityRef = { id: "", name: "" }
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    user: { id: "test-user" },
    facility: facilityRef,
  })),
}))
vi.mock("@/lib/actions/facility-assignment", () => ({
  getCallerFacilityIds: vi.fn(async () => [facilityRef.id]),
}))

import { prisma } from "@/lib/db"
import { getContracts } from "@/lib/actions/contracts/list"
import { getContract } from "@/lib/actions/contracts/get-contract"
import { PRICE_DISCREPANCY_SUPPRESSED_WHERE } from "@/lib/cog/savings"

let hasDb = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL)
if (hasDb) {
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    hasDb = false
  }
}

describe.skipIf(!hasDb)("contracts list spend equals the contract header spend (seeded data)", () => {
  it("matches for every contract at every seeded facility", async () => {
    const facilities = await prisma.facility.findMany({
      where: { contracts: { some: {} } },
      select: { id: true, name: true },
    })
    expect(facilities.length).toBeGreaterThan(0)
    let compared = 0
    for (const f of facilities) {
      facilityRef.id = f.id
      facilityRef.name = f.name
      const rows = []
      for (let page = 1; ; page++) {
        const { contracts, total } = await getContracts({
          page,
          pageSize: 100,
          facilityScope: "this",
        })
        rows.push(...contracts)
        if (rows.length >= total || contracts.length === 0) break
      }
      for (const row of rows) {
        const header = await getContract(row.id)
        expect(
          Number(row.currentSpend),
          `${f.name} / ${row.name}`,
        ).toBeCloseTo(Number(header.currentSpend), 2)
        compared += 1
      }
    }
    expect(compared).toBeGreaterThan(0)
  }, 300_000)

  it("splits price-discrepancy rows into priced and held-for-review with none lost to NULLs", async () => {
    const where = { matchStatus: { in: ["price_variance" as const, "off_contract_item" as const] } }
    const [all, priced, held] = await Promise.all([
      prisma.cOGRecord.count({ where }),
      prisma.cOGRecord.count({ where: { ...where, NOT: PRICE_DISCREPANCY_SUPPRESSED_WHERE } }),
      prisma.cOGRecord.count({ where: { ...where, ...PRICE_DISCREPANCY_SUPPRESSED_WHERE } }),
    ])
    expect(priced + held).toBe(all)
  })
})
