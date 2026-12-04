import { UNCATEGORIZED_CATEGORY } from "@/lib/contracts/category-canonical"

export interface ConversionCategoryInput {
  category: string
  savingsOpportunity: number
  volumeSharePct: number
  aboveBenchmarkAsp?: boolean
}

export interface ConversionTarget {
  category: string
  savingsOpportunity: number
  pctOfTotalBenefit: number
  cumulativeBenefitPct: number
  volumeSharePct: number
  aboveBenchmarkAsp: boolean
}

export interface ConversionTargetsResult {
  targets: ConversionTarget[]
  headline: string | null
  totalBenefit: number
  unallocatedBenefit: number
}

const KNEE_THRESHOLD = 0.66

export function computeConversionTargets(
  categories: ConversionCategoryInput[],
): ConversionTargetsResult {
  const totalBenefit = categories.reduce(
    (s, c) => s + Math.max(0, c.savingsOpportunity),
    0,
  )

  if (totalBenefit <= 0) {
    return { targets: [], headline: null, totalBenefit: 0, unallocatedBenefit: 0 }
  }

  const unallocatedBenefit = categories
    .filter((c) => c.category === UNCATEGORIZED_CATEGORY)
    .reduce((s, c) => s + Math.max(0, c.savingsOpportunity), 0)

  const sorted = [...categories]
    .filter((c) => c.savingsOpportunity > 0 && c.category !== UNCATEGORIZED_CATEGORY)
    .sort((a, b) => b.savingsOpportunity - a.savingsOpportunity)

  let cumBenefit = 0
  const targets: ConversionTarget[] = sorted.map((c) => {
    const pct = c.savingsOpportunity / totalBenefit
    cumBenefit += pct
    return {
      category: c.category,
      savingsOpportunity: c.savingsOpportunity,
      pctOfTotalBenefit: pct,
      cumulativeBenefitPct: cumBenefit,
      volumeSharePct: c.volumeSharePct,
      aboveBenchmarkAsp: c.aboveBenchmarkAsp ?? false,
    }
  })

  if (targets.length === 0) {
    return { targets, headline: null, totalBenefit, unallocatedBenefit }
  }

  const knee =
    targets.find((t) => t.cumulativeBenefitPct >= KNEE_THRESHOLD) ?? targets[0]!

  const headline = `Converting ${pct(knee.volumeSharePct)} of ${
    knee.category
  } volume yields ${pct(
    knee.cumulativeBenefitPct,
  )} of total financial benefit while requiring only ${pct(
    knee.volumeSharePct,
  )} physician behavior change.`

  return { targets, headline, totalBenefit, unallocatedBenefit }
}

function pct(fraction: number): string {
  return `${Math.round(fraction * 100)}%`
}
