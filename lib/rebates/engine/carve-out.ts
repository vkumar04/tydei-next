import type {
  CarveOutConfig,
  CarveOutLineConfig,
  CarveOutLineResult,
  EngineOptions,
  PeriodData,
  PurchaseRecord,
  RebateResult,
} from "./types"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

type PurchaseTotalsByKey = Map<string, { totalSpend: number; totalUnits: number }>

function indexPurchasesBySku(purchases: PurchaseRecord[]): PurchaseTotalsByKey {
  const index: PurchaseTotalsByKey = new Map()
  for (const p of purchases) {
    const key = normalizeSku(p.referenceNumber)
    if (!key) continue
    const totals = index.get(key)
    if (totals) {
      totals.totalSpend += p.extendedPrice
      totals.totalUnits += p.quantity
    } else {
      index.set(key, { totalSpend: p.extendedPrice, totalUnits: p.quantity })
    }
  }
  return index
}

function aggregateLinePurchases(
  line: CarveOutLineConfig,
  index: PurchaseTotalsByKey,
): { totalSpend: number; totalUnits: number } {
  const lineKey = normalizeSku(line.referenceNumber)
  const totals = lineKey ? index.get(lineKey) : undefined
  return totals
    ? { totalSpend: totals.totalSpend, totalUnits: totals.totalUnits }
    : { totalSpend: 0, totalUnits: 0 }
}

function evaluateLine(
  line: CarveOutLineConfig,
  index: PurchaseTotalsByKey,
): CarveOutLineResult {
  const { totalSpend, totalUnits } = aggregateLinePurchases(line, index)

  switch (line.rateType) {
    case "PERCENT_OF_SPEND": {
      if (line.rebatePercent == null) {
        return {
          referenceNumber: line.referenceNumber,
          rateType: line.rateType,
          totalSpend,
          totalUnits,
          lineRebate: 0,
          warning: `Carve-out line ${line.referenceNumber}: rebatePercent required for PERCENT_OF_SPEND rate type`,
        }
      }
      return {
        referenceNumber: line.referenceNumber,
        rateType: line.rateType,
        totalSpend,
        totalUnits,
        lineRebate: totalSpend * line.rebatePercent,
      }
    }
    case "FIXED_PER_UNIT": {
      if (line.rebatePerUnit == null) {
        return {
          referenceNumber: line.referenceNumber,
          rateType: line.rateType,
          totalSpend,
          totalUnits,
          lineRebate: 0,
          warning: `Carve-out line ${line.referenceNumber}: rebatePerUnit required for FIXED_PER_UNIT rate type`,
        }
      }
      return {
        referenceNumber: line.referenceNumber,
        rateType: line.rateType,
        totalSpend,
        totalUnits,
        lineRebate: totalUnits * line.rebatePerUnit,
      }
    }
    default: {
      const _never: never = line.rateType
      void _never
      return {
        referenceNumber: line.referenceNumber,
        rateType: line.rateType,
        totalSpend,
        totalUnits,
        lineRebate: 0,
        warning: `Carve-out line ${line.referenceNumber}: unknown rateType`,
      }
    }
  }
}

export function calculateCarveOut(
  config: CarveOutConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const warnings: string[] = []
  const carveOutLines: CarveOutLineResult[] = []

  let rebateEarned = 0
  let eligibleSpend = 0

  const index = indexPurchasesBySku(periodData.purchases)
  for (const line of config.lines) {
    const lineResult = evaluateLine(line, index)
    carveOutLines.push(lineResult)
    rebateEarned += lineResult.lineRebate
    eligibleSpend += lineResult.totalSpend
    if (lineResult.warning !== undefined) {
      warnings.push(lineResult.warning)
    }
  }

  return {
    type: "CARVE_OUT",
    rebateEarned,
    priceReductionValue: 0,
    eligibleSpend,
    tierResult: null,
    carveOutLines,
    trueUpAdjustment: 0,
    warnings,
    errors: [],
    periodLabel,
  }
}
