import { normalizeSku } from "@/lib/contracts/normalize-sku"
import type { CarveOutConfig } from "@/lib/rebates/engine/types"

export interface CarveOutPricingRow {
  id: string
  vendorItemNo: string
  carveOutPercent: { toString(): string } | number | null
  createdAt: Date
}

function isNewer(a: CarveOutPricingRow, b: CarveOutPricingRow): boolean {
  const dt = a.createdAt.getTime() - b.createdAt.getTime()
  if (dt !== 0) return dt > 0
  return a.id > b.id
}

export function buildCarveOutLines(
  rows: readonly CarveOutPricingRow[],
): CarveOutConfig["lines"] {
  const winners = new Map<string, CarveOutPricingRow>()
  for (const row of rows) {
    if (row.carveOutPercent === null) continue
    const key = normalizeSku(row.vendorItemNo)
    if (!key) continue
    const current = winners.get(key)
    if (!current || isNewer(row, current)) winners.set(key, row)
  }
  return Array.from(winners.values(), (p) => ({
    referenceNumber: p.vendorItemNo,
    rateType: "PERCENT_OF_SPEND" as const,
    rebatePercent: Number(p.carveOutPercent),
  }))
}
