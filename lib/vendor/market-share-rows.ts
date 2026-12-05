export interface MarketShareCategoryInput {
  category: string
  vendorShare: number
  totalMarket: number
  trend: "up" | "down" | "flat" | null
}

export interface MarketShareCategoryRow {
  category: string
  yourSpend: number
  totalMarket: number
  sharePct: number
  trend: "up" | "down" | "flat" | null
}

export function marketShareCategoryRows(
  byCategory: readonly MarketShareCategoryInput[],
): MarketShareCategoryRow[] {
  return byCategory
    .map((c) => ({
      category: c.category,
      yourSpend: c.vendorShare,
      totalMarket: c.totalMarket,
      sharePct:
        c.totalMarket > 0
          ? Math.round((c.vendorShare / c.totalMarket) * 1000) / 10
          : 0,
      trend: c.trend,
    }))
    .sort((a, b) => b.sharePct - a.sharePct)
}

export function marketShareDeltaPp(
  currentSharePct: number,
  priorSharePct: number | null,
): number | null {
  if (priorSharePct === null) return null
  return Math.round((currentSharePct - priorSharePct) * 10) / 10
}
