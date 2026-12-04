import { describe, expect, it } from "vitest"
import { prisma } from "@/lib/db"
import {
  PRICE_DISCREPANCY_SUPPRESSED_WHERE,
  cogRowPriceDiscrepancyReason,
} from "@/lib/cog/savings"

let hasDb = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL)
if (hasDb) {
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    hasDb = false
  }
}

const discrepancyWhere = {
  matchStatus: { in: ["price_variance" as const, "off_contract_item" as const] },
}

describe.skipIf(!hasDb)("price-discrepancy held-for-review split (seeded data)", () => {
  it("splits rows into priced and held with none lost to NULLs", async () => {
    const [all, priced, held] = await Promise.all([
      prisma.cOGRecord.count({ where: discrepancyWhere }),
      prisma.cOGRecord.count({
        where: { ...discrepancyWhere, NOT: PRICE_DISCREPANCY_SUPPRESSED_WHERE },
      }),
      prisma.cOGRecord.count({
        where: { ...discrepancyWhere, ...PRICE_DISCREPANCY_SUPPRESSED_WHERE },
      }),
    ])
    expect(priced + held).toBe(all)
  })

  it("holds exactly the rows cogRowPriceDiscrepancyReason names", async () => {
    const rows = await prisma.cOGRecord.findMany({
      where: { ...discrepancyWhere, savingsAmount: null },
      select: { id: true, savingsAmount: true, savingsSuppressedReason: true, uomMismatch: true },
    })
    const held = await prisma.cOGRecord.findMany({
      where: { ...discrepancyWhere, ...PRICE_DISCREPANCY_SUPPRESSED_WHERE },
      select: { id: true },
    })
    const heldIds = new Set(held.map((r) => r.id))
    const disagreements = rows.filter(
      (row) => heldIds.has(row.id) !== (cogRowPriceDiscrepancyReason(row) !== null),
    )
    expect(disagreements.map((r) => r.id)).toEqual([])
  }, 120_000)
})
