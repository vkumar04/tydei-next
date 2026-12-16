export interface PricingFileItem {
  itemNumber: string
  description: string
  proposedPrice: number
  currentPrice?: number | null
  estimatedAnnualQty?: number | null
}

export interface PricingFileLineResult extends PricingFileItem {
  currentPrice: number | null
  variance: number | null
  variancePercent: number | null
  savingsOpportunity: number | null
}

export interface PricingFileSummary {
  totalItems: number
  itemsWithCOGMatch: number
  itemsWithoutCOGMatch: number
  avgVariancePercent: number
  totalProposedAnnualSpend: number
  totalCurrentAnnualSpend: number
  unmatchedProposedAnnualSpend: number
  potentialSavings: number
  itemsBelowCOG: number
  itemsAboveCOG: number
}

export interface PricingFileAnalysis {
  lines: PricingFileLineResult[]
  summary: PricingFileSummary
}

function analyzeLine(item: PricingFileItem): PricingFileLineResult {
  const currentPrice =
    item.currentPrice === undefined || item.currentPrice === null
      ? null
      : item.currentPrice
  const qty =
    item.estimatedAnnualQty === undefined || item.estimatedAnnualQty === null
      ? null
      : item.estimatedAnnualQty

  if (currentPrice === null) {
    return {
      ...item,
      currentPrice: null,
      variance: null,
      variancePercent: null,
      savingsOpportunity: null,
    }
  }

  const variance = item.proposedPrice - currentPrice
  const variancePercent =
    currentPrice !== 0 ? (variance / currentPrice) * 100 : 0
  const savingsOpportunity =
    variance < 0 && qty !== null && qty > 0
      ? (currentPrice - item.proposedPrice) * qty
      : null

  return {
    ...item,
    currentPrice,
    variance,
    variancePercent,
    savingsOpportunity,
  }
}

export function analyzePricingFile(
  items: PricingFileItem[],
): PricingFileAnalysis {
  const lines = items.map(analyzeLine)

  let itemsWithCOGMatch = 0
  let itemsWithoutCOGMatch = 0
  let totalProposedAnnualSpend = 0
  let totalCurrentAnnualSpend = 0
  let unmatchedProposedAnnualSpend = 0
  let potentialSavings = 0
  let itemsBelowCOG = 0
  let itemsAboveCOG = 0
  let varianceSum = 0
  let varianceCount = 0

  for (const line of lines) {
    const qty =
      line.estimatedAnnualQty === undefined || line.estimatedAnnualQty === null
        ? 0
        : line.estimatedAnnualQty

    if (line.currentPrice === null) {
      itemsWithoutCOGMatch++
      unmatchedProposedAnnualSpend += line.proposedPrice * qty
      continue
    }

    itemsWithCOGMatch++
    totalProposedAnnualSpend += line.proposedPrice * qty
    totalCurrentAnnualSpend += line.currentPrice * qty

    if (line.variancePercent !== null) {
      varianceSum += line.variancePercent
      varianceCount++
    }

    if (line.variance !== null) {
      if (line.variance < 0) itemsBelowCOG++
      else if (line.variance > 0) itemsAboveCOG++
    }

    if (line.savingsOpportunity !== null) {
      potentialSavings += line.savingsOpportunity
    }
  }

  const avgVariancePercent = varianceCount > 0 ? varianceSum / varianceCount : 0

  return {
    lines,
    summary: {
      totalItems: lines.length,
      itemsWithCOGMatch,
      itemsWithoutCOGMatch,
      avgVariancePercent,
      totalProposedAnnualSpend,
      totalCurrentAnnualSpend,
      unmatchedProposedAnnualSpend,
      potentialSavings,
      itemsBelowCOG,
      itemsAboveCOG,
    },
  }
}
