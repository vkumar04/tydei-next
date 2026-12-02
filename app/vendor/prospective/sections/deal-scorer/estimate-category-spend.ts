import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

export interface CategorySpendBenchmark {
  category: string
  itemNumber: string
}

export interface CategorySpendReference {
  benchmarks: CategorySpendBenchmark[] | undefined
  currentPriceBySku: Map<string, number>
  usageVolumeBySku: Map<string, number>
  usageCurrentRevenue: number
  currentShare: string
}

export function estimateCategorySpendFromFiles(
  category: string,
  ref: CategorySpendReference,
): number {
  const {
    benchmarks,
    currentPriceBySku,
    usageVolumeBySku,
    usageCurrentRevenue,
    currentShare,
  } = ref
  let revenue = 0
  if (category) {
    const wanted = canonicalizeCategoryName(category)
    for (const b of benchmarks ?? []) {
      if (canonicalizeCategoryName(b.category) !== wanted) continue
      const sku = normalizeSku(b.itemNumber)
      const price = currentPriceBySku.get(sku)
      const vol = usageVolumeBySku.get(sku)
      if (price != null && vol != null) revenue += price * vol
    }
  } else {
    revenue = usageCurrentRevenue
  }
  if (revenue <= 0) return 0
  const sharePct = Number(currentShare)
  return sharePct > 0 && sharePct <= 100
    ? revenue / (sharePct / 100)
    : revenue
}
