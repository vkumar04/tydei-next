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

const SEED_BATCH_MS = 10_000
const SEED_CONTRACT_COUNT = 20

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
    const oldest = await prisma.contract.findFirst({
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    })
    const seedBatchEnd = new Date((oldest?.createdAt.getTime() ?? 0) + SEED_BATCH_MS)
    const seeded = new Set(
      (
        await prisma.contract.findMany({
          where: { createdAt: { lte: seedBatchEnd } },
          select: { id: true },
        })
      ).map((c) => c.id),
    )
    expect(seeded.size).toBeGreaterThanOrEqual(SEED_CONTRACT_COUNT)
    const facilities = await prisma.facility.findMany({
      where: { contracts: { some: {} } },
      select: { id: true, name: true },
    })
    expect(facilities.length).toBeGreaterThan(0)
    let compared = 0
    const listedSeeded = new Set<string>()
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
        if (!seeded.has(row.id)) continue
        listedSeeded.add(row.id)
        const header = await getContract(row.id)
        expect(
          Number(row.currentSpend),
          `${f.name} / ${row.name}`,
        ).toBeCloseTo(Number(header.currentSpend), 2)
        compared += 1
      }
    }
    expect(listedSeeded.size).toBe(seeded.size)
    expect(compared).toBeGreaterThanOrEqual(listedSeeded.size)
  }, 300_000)
})
