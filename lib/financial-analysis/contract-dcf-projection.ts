import {
  projectRebateAccrualSchedule,
  type AccrualMethod,
  type AccrualBoundaryRule,
  type AccrualTier,
} from "@/lib/contracts/rebate-accrual-schedule"
import {
  computePurchaseDividendImpact,
  type DividendAssumptions,
  type ProformaPnL,
  type PurchaseScenario,
} from "./proforma-pnl"

export interface ContractDcfYear {
  year: number
  cases: number
  operatingDividend: number
  contractSpend: number
  cumulativeContractSpend: number
  qualifyingSpend: number
  growthBaselineApplied: number
  tierAchieved: number
  rebatePercent: number
  rebate: number
  rebateUplift: number
  ownerDividend: number
  presentValue: number
  cumulativePresentValue: number
}

export interface ContractDcfProjection {
  years: ContractDcfYear[]
  netPresentValue: number
  proposalNetPresentValue: number
  growthPercent: number
  capitalOutlay: number
  paybackYears: number | null
  totalRebate: number
  totalRebatePv: number
  firstTier: number
  lastTier: number
  tierStepsUp: boolean
}

export interface ContractDcfInput {
  proforma: ProformaPnL
  purchase: PurchaseScenario
  assumptions: DividendAssumptions
  baseAnnualSpend: number
  tiers: AccrualTier[]
  usageGrowthPercent?: number
  rebateMethod?: AccrualMethod
  boundaryRule?: AccrualBoundaryRule
  spendBaseline?: number | null
  growthOnly?: boolean
  periodCap?: number | null
}

export function computeContractDcfProjection(
  input: ContractDcfInput,
): ContractDcfProjection {
  const {
    proforma,
    purchase,
    assumptions,
    baseAnnualSpend,
    tiers,
    usageGrowthPercent,
    rebateMethod = "cumulative",
    boundaryRule = "exclusive",
    spendBaseline = null,
    growthOnly = false,
    periodCap = null,
  } = input

  const horizon = Math.max(1, Math.floor(assumptions.dcfProjectionYears))
  const g =
    usageGrowthPercent === undefined
      ? assumptions.cashFlowGrowthPct
      : usageGrowthPercent / 100
  const r = assumptions.discountRatePct
  const distPct = assumptions.dcfPctOfEbitda
  const capital = purchase.capitalOutlay
  const growthFactor = (year: number) => Math.pow(1 + g, year - 1)

  const effectiveAssumptions: DividendAssumptions = {
    ...assumptions,
    cashFlowGrowthPct: g,
    dcfProjectionYears: horizon,
  }
  const proposalImpact = computePurchaseDividendImpact(
    proforma,
    purchase,
    effectiveAssumptions,
  )
  const operatingBase = proposalImpact.operatingDividendImpact

  const accrual = projectRebateAccrualSchedule({
    tiers,
    periodProjections: Array.from({ length: horizon }, (_, i) => ({
      periodNumber: i + 1,
      projectedSpend: baseAnnualSpend * growthFactor(i + 1),
    })),
    method: rebateMethod,
    boundaryRule,
    spendBaseline,
    growthOnly,
    periodCap,
    periodMonths: 12,
  })

  const years: ContractDcfYear[] = []
  let cumulativePv = -capital

  for (let year = 1; year <= horizon; year++) {
    const vf = growthFactor(year)
    const period = accrual[year - 1]

    const operatingDividend = operatingBase * vf

    const rebate = period?.projectedRebate ?? 0
    const rebateUplift = rebate * distPct
    const ownerDividend = operatingDividend + rebateUplift
    const presentValue = ownerDividend / Math.pow(1 + r, year)

    cumulativePv += presentValue

    years.push({
      year,
      cases: purchase.incrementalCases * vf,
      operatingDividend,
      contractSpend: period?.projectedSpend ?? 0,
      cumulativeContractSpend: period?.cumulativeSpend ?? 0,
      qualifyingSpend: period?.qualifyingSpend ?? 0,
      growthBaselineApplied: period?.growthBaselineApplied ?? 0,
      tierAchieved: period?.achievedTier ?? 0,
      rebatePercent: period?.rebateAccrualPercent ?? 0,
      rebate,
      rebateUplift,
      ownerDividend,
      presentValue,
      cumulativePresentValue: cumulativePv,
    })
  }

  let paybackYears: number | null = null
  let prev = -capital
  for (const y of years) {
    if (y.cumulativePresentValue >= 0) {
      const frac = y.presentValue > 0 ? -prev / y.presentValue : 0
      paybackYears = y.year - 1 + Math.min(Math.max(frac, 0), 1)
      break
    }
    prev = y.cumulativePresentValue
  }

  const totalRebate = years.reduce((s, y) => s + y.rebate, 0)
  const totalRebatePv = years.reduce(
    (s, y) => s + y.rebateUplift / Math.pow(1 + r, y.year),
    0,
  )
  const firstTier = years[0]?.tierAchieved ?? 0
  const lastTier = years[years.length - 1]?.tierAchieved ?? 0

  return {
    years,
    netPresentValue: proposalImpact.netPresentValue + totalRebatePv,
    proposalNetPresentValue: proposalImpact.netPresentValue,
    growthPercent: g * 100,
    capitalOutlay: capital,
    paybackYears,
    totalRebate,
    totalRebatePv,
    firstTier,
    lastTier,
    tierStepsUp: lastTier > firstTier,
  }
}
