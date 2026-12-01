/**
 * Unified rebate engine — CARVE_OUT (subsystem 7).
 *
 * Pure function: given a CarveOutConfig and a PeriodData snapshot, returns
 * a standardized RebateResult. Carve-outs apply a per-reference-number
 * rate (PERCENT_OF_SPEND or FIXED_PER_UNIT) to purchases matching each
 * configured line. There are no tiers: each line is a flat rate applied
 * to the spend/units recorded under its reference number.
 *
 * ─── Behavior ─────────────────────────────────────────────────
 * - For each CarveOutLineConfig:
 *     1. Filter periodData.purchases by referenceNumber
 *     2. Sum extendedPrice → totalSpend, quantity → totalUnits
 *     3. Apply rate by rateType (type-narrowed switch):
 *          PERCENT_OF_SPEND: lineRebate = totalSpend × rebatePercent (decimal)
 *          FIXED_PER_UNIT : lineRebate = totalUnits × rebatePerUnit
 *     4. Surface a warning (non-fatal) when the required rate field is
 *        missing; the line contributes 0 rebate in that case.
 * - Aggregate:
 *     rebateEarned = Σ lineRebate
 *     eligibleSpend = Σ line totalSpend
 *
 * No tiers, no price reduction, no true-up — carve-out is intentionally
 * simple. Tie-in capital wraps this engine for amortization scenarios.
 */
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

// Bug 2026-06-08 ("carve out is not calculating any transaction"): COG and
// pricing-file SKUs drift in case/whitespace, and the COG→contract matcher
// already keys on `normalizeSku`. Matching the carve-out line to its
// purchases by RAW string equality meant an on-contract COG row whose
// vendorItemNo differed from the pricing SKU only by case/whitespace
// contributed $0. Match on the canonical SKU key so carve-out agrees with
// the rest of the matching pipeline. (normalizeSku is conservative — it
// folds only case + whitespace, never separators, so distinct SKUs stay
// distinct.)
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
      index.set(key, { totalSpend: 0 + p.extendedPrice, totalUnits: 0 + p.quantity })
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

  // Type-narrowed dispatch on rateType.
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
      // Exhaustiveness guard — unreachable with typed input.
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
