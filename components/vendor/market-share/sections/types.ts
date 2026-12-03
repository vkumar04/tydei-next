export interface CategoryRow {
  category: string
  yourSpend: number
  totalMarket: number
  sharePct: number
  trend: "up" | "down" | "flat" | null
}

export interface FacilityRow {
  facility: string
  yourSpend: number
  totalSpend: number
  sharePct: number
}

export interface SimilarPair {
  a: string
  b: string
  similarity: number
}

export interface MarketShareStats {
  totalCategories: number
  overallSharePct: number
  activeContracts: number
  revenueRank: number
  totalVendorSpend: number
  totalMarketSpend: number
  priorSharePct: number | null
}
