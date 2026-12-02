import {
  buildMacrsSchedule,
  type DepreciationEntry,
} from "@/lib/financial-analysis/macrs"
import { computeIRR, computeNPV } from "@/lib/financial-analysis/npv"
import { computePriceLockCost } from "@/lib/financial-analysis/price-lock"
import { projectRebates } from "@/lib/financial-analysis/rebate-projection"

export interface CapitalROIInput {
  capitalCost: number
  years: number
  discountRate: number
  payUpfront: boolean
  taxRate: number
  annualSpend: number
  rebateRate: number
  growthRatePerYear: number
  marketDeclineRate: number
}

export interface CapitalROIResult {
  depreciation: DepreciationEntry[]
  rebates: number[]
  priceLockCost: number[]
  cashflows: number[]
  npv: number
  irr: number | null
  totalRebate: number
  totalTaxSavings: number
  totalOpportunityCost: number
}

export function computeCapitalROI(input: CapitalROIInput): CapitalROIResult {
  const {
    capitalCost,
    years,
    discountRate,
    payUpfront,
    taxRate,
    annualSpend,
    rebateRate,
    growthRatePerYear,
    marketDeclineRate,
  } = input

  const depreciation = buildMacrsSchedule({ capitalCost, taxRate })
  const { yearlyRebates, totalRebate } = projectRebates({
    annualSpend,
    rebateRate,
    years,
    growthRatePerYear,
  })
  const { yearlyCost: priceLockCost, totalOpportunityCost } =
    computePriceLockCost({
      annualSpend,
      years,
      marketDeclineRate,
    })

  const amortizedOutflow = payUpfront ? 0 : years > 0 ? capitalCost / years : 0

  const cashflows: number[] = Array.from({ length: years + 1 }, () => 0)
  cashflows[0] = payUpfront ? -capitalCost : 0

  let totalTaxSavings = 0
  for (let t = 1; t <= years; t++) {
    const entry = depreciation[t - 1]
    const taxSavings = entry ? entry.taxSavings : 0
    totalTaxSavings += taxSavings
    const rebate = yearlyRebates[t - 1] ?? 0
    const plCost = priceLockCost[t - 1] ?? 0
    cashflows[t] = rebate + taxSavings - plCost - amortizedOutflow
  }

  const npv = computeNPV(cashflows, discountRate)
  const irr = computeIRR(cashflows)

  return {
    depreciation,
    rebates: yearlyRebates,
    priceLockCost,
    cashflows,
    npv,
    irr,
    totalRebate,
    totalTaxSavings,
    totalOpportunityCost,
  }
}
