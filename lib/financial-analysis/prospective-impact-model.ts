export interface FacilityModelAssumptions {
  netRevenue: number
  currentVendorSpend: number
  annualCaseVolume: number

  supplyCostPctOfRevenue: number
  ebitdaMarginPct: number
  dcfPctOfEbitda: number
  discountRatePct: number
  cashFlowGrowthPct: number
  dcfProjectionYears: number
  terminalGrowthPct?: number
}

export const DEFAULT_TERMINAL_GROWTH_PCT = 0.03

export const IMPLIED_SUPPLY_COST_PCT = 0.3

export const EV_MULTIPLES = {
  conservative: 10,
  expected: 12,
  aggressive: 14,
} as const

export type EvScenario = keyof typeof EV_MULTIPLES

export interface CurrentFinancialState {
  vendorSpend: number
  netRevenue: number
  ebitda: number
  distributableCashFlowPerYear: number
  dcf: number
  dcfExplicit: number
  dcfTerminalValue: number
  ebitdaMarginPct: number
}

export interface EnterpriseValueByMultiple {
  scenario: EvScenario
  multiple: number
  currentEv: number
  incrementalEv: number
  futureEv: number
}

export interface ProspectiveImpact {
  annualSupplySavings: number
  savingsPctOfSpend: number
  impactToEbitda: number
  impactToMarginPoints: number
  impactToDistributableCashFlow: number
  impactPerCase: number
  futureEbitda: number
  futureEbitdaMarginPct: number
  enterpriseValue: EnterpriseValueByMultiple[]
}

export interface FacilityProspectiveModel {
  current: CurrentFinancialState
  impact: ProspectiveImpact
}

export function discountedCashFlow(
  baseCashFlow: number,
  years: number,
  discount: number,
  growth: number,
): number {
  const n = Math.max(0, Math.floor(years))
  if (n === 0) return 0
  let pv = 0
  for (let t = 1; t <= n; t++) {
    pv += (baseCashFlow * Math.pow(1 + growth, t - 1)) / Math.pow(1 + discount, t)
  }
  return pv
}

export interface DcfBreakdown {
  explicitPv: number
  terminalValuePv: number
  total: number
}

export function discountedCashFlowWithTerminalValue(
  baseCashFlow: number,
  years: number,
  discount: number,
  growth: number,
  terminalGrowth: number,
): DcfBreakdown {
  const n = Math.max(0, Math.floor(years))
  const explicitPv = discountedCashFlow(baseCashFlow, n, discount, growth)
  if (n === 0 || baseCashFlow <= 0) {
    return { explicitPv, terminalValuePv: 0, total: explicitPv }
  }
  const fcfFinalYear = baseCashFlow * Math.pow(1 + growth, n - 1)
  const safeTerminalGrowth = Math.min(terminalGrowth, discount - 0.005)
  const spread = discount - safeTerminalGrowth
  const terminalValue =
    spread > 0 ? (fcfFinalYear * (1 + safeTerminalGrowth)) / spread : 0
  const terminalValuePv = terminalValue / Math.pow(1 + discount, n)
  return { explicitPv, terminalValuePv, total: explicitPv + terminalValuePv }
}

export function computeFacilityProspectiveModel(
  assumptions: FacilityModelAssumptions,
  annualSupplySavings: number,
): FacilityProspectiveModel {
  const {
    netRevenue,
    currentVendorSpend,
    annualCaseVolume,
    ebitdaMarginPct,
    dcfPctOfEbitda,
    discountRatePct,
    cashFlowGrowthPct,
    dcfProjectionYears,
    terminalGrowthPct,
  } = assumptions

  const ebitda = netRevenue * ebitdaMarginPct
  const distributableCashFlowPerYear = ebitda * dcfPctOfEbitda
  const dcfBreakdown = discountedCashFlowWithTerminalValue(
    distributableCashFlowPerYear,
    dcfProjectionYears,
    discountRatePct,
    cashFlowGrowthPct,
    terminalGrowthPct ?? DEFAULT_TERMINAL_GROWTH_PCT,
  )

  const current: CurrentFinancialState = {
    vendorSpend: currentVendorSpend,
    netRevenue,
    ebitda,
    distributableCashFlowPerYear,
    dcf: dcfBreakdown.total,
    dcfExplicit: dcfBreakdown.explicitPv,
    dcfTerminalValue: dcfBreakdown.terminalValuePv,
    ebitdaMarginPct,
  }

  const savings = Math.max(0, annualSupplySavings)
  const futureEbitda = ebitda + savings
  const futureEbitdaMarginPct = netRevenue > 0 ? futureEbitda / netRevenue : 0

  const impact: ProspectiveImpact = {
    annualSupplySavings: savings,
    savingsPctOfSpend: currentVendorSpend > 0 ? savings / currentVendorSpend : 0,
    impactToEbitda: savings,
    impactToMarginPoints:
      netRevenue > 0 ? (savings / netRevenue) * 100 : 0,
    impactToDistributableCashFlow: savings * dcfPctOfEbitda,
    impactPerCase: annualCaseVolume > 0 ? savings / annualCaseVolume : 0,
    futureEbitda,
    futureEbitdaMarginPct,
    enterpriseValue: computeEnterpriseValueScenarios(ebitda, savings),
  }

  return { current, impact }
}

export function computeEnterpriseValueScenarios(
  currentEbitda: number,
  deltaEbitda: number,
): EnterpriseValueByMultiple[] {
  return (Object.keys(EV_MULTIPLES) as EvScenario[]).map((scenario) => {
    const multiple = EV_MULTIPLES[scenario]
    const currentEv = currentEbitda * multiple
    const incrementalEv = deltaEbitda * multiple
    return {
      scenario,
      multiple,
      currentEv,
      incrementalEv,
      futureEv: currentEv + incrementalEv,
    }
  })
}

export interface DealScenarioInput {
  currentVendorSpend: number
  priceChangePct: number
  conversionPct: number
  volumeGrowthPct: number
}

export function computeDealScenarioSavings(input: DealScenarioInput): number {
  const priceReduction = Math.max(0, -input.priceChangePct)
  const conversion = Math.min(1, Math.max(0, input.conversionPct))
  const base =
    input.currentVendorSpend * conversion * (1 + input.volumeGrowthPct)
  const savings = base * priceReduction
  return Number.isFinite(savings) && savings > 0 ? savings : 0
}

export const DEFAULT_FACILITY_ASSUMPTIONS: FacilityModelAssumptions = {
  netRevenue: 41_700_000,
  currentVendorSpend: 12_500_000,
  annualCaseVolume: 5_000,
  supplyCostPctOfRevenue: 0.3,
  ebitdaMarginPct: 0.3,
  dcfPctOfEbitda: 0.8,
  discountRatePct: 0.1,
  cashFlowGrowthPct: 0.03,
  dcfProjectionYears: 5,
  terminalGrowthPct: DEFAULT_TERMINAL_GROWTH_PCT,
}
