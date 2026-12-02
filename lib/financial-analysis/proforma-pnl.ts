import {
  computeEnterpriseValueScenarios,
  discountedCashFlow,
  DEFAULT_FACILITY_ASSUMPTIONS,
  type EnterpriseValueByMultiple,
  type FacilityModelAssumptions,
} from "./prospective-impact-model"
import { computePaybackAnalysis } from "./payback-analysis"

export type DividendAssumptions = Pick<
  FacilityModelAssumptions,
  "dcfPctOfEbitda" | "discountRatePct" | "cashFlowGrowthPct" | "dcfProjectionYears"
>

export const DEFAULT_DIVIDEND_ASSUMPTIONS: DividendAssumptions = {
  dcfPctOfEbitda: DEFAULT_FACILITY_ASSUMPTIONS.dcfPctOfEbitda,
  discountRatePct: DEFAULT_FACILITY_ASSUMPTIONS.discountRatePct,
  cashFlowGrowthPct: DEFAULT_FACILITY_ASSUMPTIONS.cashFlowGrowthPct,
  dcfProjectionYears: DEFAULT_FACILITY_ASSUMPTIONS.dcfProjectionYears,
}

export interface ProformaLineItems {
  standardBillingRevenue: number
  contractualAdjustment: number
  salaryBenefits: number
  medicalSupplies: number
  smallEquipment: number
  officeExpenses: number
  legal: number
  computerServices: number
  managementFees: number
  billingCollection: number
  otherOutsideServices: number
  insurance: number
  administrative: number
  rentTiUtilities: number
  otherFacility: number
  repairsMaintenance: number
  propTax: number
  stateTaxes: number
  softwareMaintenance: number
  equipRentInterestOther: number
  caseVolume: number
}

export const DEFAULT_PROFORMA_LINE_ITEMS: ProformaLineItems = {
  standardBillingRevenue: 267_441_411,
  contractualAdjustment: 235_348_442,
  salaryBenefits: 2_987_260,
  medicalSupplies: 12_316_248,
  smallEquipment: 6_000,
  officeExpenses: 12_000,
  legal: 6_000,
  computerServices: 33_600,
  managementFees: 962_789,
  billingCollection: 962_789,
  otherOutsideServices: 154_000,
  insurance: 60_000,
  administrative: 52_800,
  rentTiUtilities: 1_095_996,
  otherFacility: 60_540,
  repairsMaintenance: 36_000,
  propTax: 68_400,
  stateTaxes: 0,
  softwareMaintenance: 66_000,
  equipRentInterestOther: 747_084,
  caseVolume: 5_200,
}

export function otherVariableTotal(li: ProformaLineItems): number {
  return (
    li.salaryBenefits +
    li.smallEquipment +
    li.officeExpenses +
    li.legal +
    li.computerServices +
    li.managementFees +
    li.billingCollection +
    li.otherOutsideServices
  )
}

export function fixedTotal(li: ProformaLineItems): number {
  return (
    li.insurance +
    li.administrative +
    li.rentTiUtilities +
    li.otherFacility +
    li.repairsMaintenance +
    li.propTax +
    li.stateTaxes +
    li.softwareMaintenance +
    li.equipRentInterestOther
  )
}

export interface ProformaPnL {
  standardBillingRevenue: number
  contractualAdjustment: number
  medicalSupplyExpense: number
  otherVariableExpense: number
  fixedExpenses: number
  caseVolume: number
}

export function lineItemsToProforma(li: ProformaLineItems): ProformaPnL {
  return {
    standardBillingRevenue: li.standardBillingRevenue,
    contractualAdjustment: li.contractualAdjustment,
    medicalSupplyExpense: li.medicalSupplies,
    otherVariableExpense: otherVariableTotal(li),
    fixedExpenses: fixedTotal(li),
    caseVolume: li.caseVolume,
  }
}

export interface ResolvedPnL {
  standardBillingRevenue: number
  contractualAdjustment: number
  totalRevenue: number
  medicalSupplyExpense: number
  otherVariableExpense: number
  totalVariableExpense: number
  fixedExpenses: number
  netOperatingIncome: number
  caseVolume: number
  revenuePerCase: number
  supplyPerCase: number
  otherVariablePerCase: number
  contributionMarginPerCase: number
  noiMarginPct: number
}

function round(n: number): number {
  return Math.round(n * 100) / 100
}

export function resolvePnL(p: ProformaPnL): ResolvedPnL {
  const totalRevenue = p.standardBillingRevenue - p.contractualAdjustment
  const totalVariableExpense = p.medicalSupplyExpense + p.otherVariableExpense
  const netOperatingIncome =
    totalRevenue - totalVariableExpense - p.fixedExpenses
  const cv = p.caseVolume || 1
  const revenuePerCase = totalRevenue / cv
  const supplyPerCase = p.medicalSupplyExpense / cv
  const otherVariablePerCase = p.otherVariableExpense / cv
  return {
    standardBillingRevenue: round(p.standardBillingRevenue),
    contractualAdjustment: round(p.contractualAdjustment),
    totalRevenue: round(totalRevenue),
    medicalSupplyExpense: round(p.medicalSupplyExpense),
    otherVariableExpense: round(p.otherVariableExpense),
    totalVariableExpense: round(totalVariableExpense),
    fixedExpenses: round(p.fixedExpenses),
    netOperatingIncome: round(netOperatingIncome),
    caseVolume: p.caseVolume,
    revenuePerCase: round(revenuePerCase),
    supplyPerCase: round(supplyPerCase),
    otherVariablePerCase: round(otherVariablePerCase),
    contributionMarginPerCase: round(
      revenuePerCase - supplyPerCase - otherVariablePerCase,
    ),
    noiMarginPct:
      totalRevenue > 0 ? round((netOperatingIncome / totalRevenue) * 100) : 0,
  }
}

export interface PurchaseScenario {
  productName: string
  supplyCostDeltaPerCase: number
  affectedCases: number
  incrementalCases: number
  revenueDeltaPerCase: number
  capitalOutlay: number
  capitalUsefulLifeYears?: number
  recurringAnnualCost: number
  caseReimbursement?: number
}

export const EMPTY_PURCHASE_SCENARIO: PurchaseScenario = {
  productName: "Proposed purchase",
  supplyCostDeltaPerCase: 0,
  affectedCases: 0,
  incrementalCases: 0,
  revenueDeltaPerCase: 0,
  capitalOutlay: 0,
  recurringAnnualCost: 0,
}

export function resolveCapitalUsefulLifeYears(
  purchase: Pick<PurchaseScenario, "capitalUsefulLifeYears">,
  assumptions: DividendAssumptions = DEFAULT_DIVIDEND_ASSUMPTIONS,
): number {
  return purchase.capitalUsefulLifeYears && purchase.capitalUsefulLifeYears > 0
    ? purchase.capitalUsefulLifeYears
    : assumptions.dcfProjectionYears
}

export type DividendVerdict = "accretive" | "dilutive" | "neutral"

export interface DividendEvScenario extends EnterpriseValueByMultiple {
  incrementalEvNetOfCapital: number
}

export interface PurchaseDividendImpact {
  before: ResolvedPnL
  after: ResolvedPnL
  noiImpact: number
  ebitdaImpact: number
  annualDividendBefore: number
  annualDividendAfter: number
  annualDividendImpact: number
  operatingDividendImpact: number
  annualCapitalCharge: number
  netPresentValue: number
  paybackYears: number | null
  capitalOutlay: number
  evScenarios: DividendEvScenario[]
  verdict: DividendVerdict
  assumptions: DividendAssumptions
}

export function computePurchaseDividendImpact(
  proforma: ProformaPnL,
  purchase: PurchaseScenario,
  assumptions: DividendAssumptions = DEFAULT_DIVIDEND_ASSUMPTIONS,
): PurchaseDividendImpact {
  const before = resolvePnL(proforma)

  const affected = purchase.affectedCases
  const inc = purchase.incrementalCases

  const incrementalRevPerCase =
    purchase.caseReimbursement !== undefined &&
    Number.isFinite(purchase.caseReimbursement) &&
    purchase.caseReimbursement >= 0
      ? purchase.caseReimbursement
      : before.revenuePerCase

  const newTotalRevenue =
    before.totalRevenue +
    purchase.revenueDeltaPerCase * affected +
    inc * (incrementalRevPerCase + purchase.revenueDeltaPerCase)

  const newMedicalSupply =
    before.medicalSupplyExpense +
    purchase.supplyCostDeltaPerCase * affected +
    inc * (before.supplyPerCase + purchase.supplyCostDeltaPerCase)

  const newOtherVariable =
    before.otherVariableExpense + inc * before.otherVariablePerCase

  const newFixed = before.fixedExpenses + purchase.recurringAnnualCost

  const after = resolvePnL({
    standardBillingRevenue: newTotalRevenue + proforma.contractualAdjustment,
    contractualAdjustment: proforma.contractualAdjustment,
    medicalSupplyExpense: newMedicalSupply,
    otherVariableExpense: newOtherVariable,
    fixedExpenses: newFixed,
    caseVolume: before.caseVolume + inc,
  })

  const noiImpact = after.netOperatingIncome - before.netOperatingIncome
  const ebitdaImpact = noiImpact

  const annualDividendBefore =
    before.netOperatingIncome * assumptions.dcfPctOfEbitda
  const operatingDividendImpact =
    after.netOperatingIncome * assumptions.dcfPctOfEbitda - annualDividendBefore

  const usefulLife = resolveCapitalUsefulLifeYears(purchase, assumptions)
  const annualCapitalCharge =
    purchase.capitalOutlay > 0 && usefulLife > 0
      ? purchase.capitalOutlay / usefulLife
      : 0

  const annualDividendImpact = operatingDividendImpact - annualCapitalCharge
  const annualDividendAfter = annualDividendBefore + annualDividendImpact

  const netPresentValue =
    discountedCashFlow(
      operatingDividendImpact,
      assumptions.dcfProjectionYears,
      assumptions.discountRatePct,
      assumptions.cashFlowGrowthPct,
    ) - purchase.capitalOutlay

  const paybackYears =
    purchase.capitalOutlay > 0
      ? computePaybackAnalysis({
          investmentCost: purchase.capitalOutlay,
          expectedAnnualBenefit: noiImpact,
          conservativeFactor: 1,
          aggressiveFactor: 1,
        }).scenarios.find((s) => s.scenario === "expected")?.paybackYears ??
        null
      : null

  const evScenarios: DividendEvScenario[] = computeEnterpriseValueScenarios(
    before.netOperatingIncome,
    ebitdaImpact,
  ).map((s) => ({
    ...s,
    incrementalEvNetOfCapital: round(s.incrementalEv - purchase.capitalOutlay),
  }))

  const verdict: DividendVerdict =
    Math.abs(annualDividendImpact) < 1
      ? "neutral"
      : annualDividendImpact > 0
        ? "accretive"
        : "dilutive"

  return {
    before,
    after,
    noiImpact: round(noiImpact),
    ebitdaImpact: round(ebitdaImpact),
    annualDividendBefore: round(annualDividendBefore),
    annualDividendAfter: round(annualDividendAfter),
    annualDividendImpact: round(annualDividendImpact),
    operatingDividendImpact: round(operatingDividendImpact),
    annualCapitalCharge: round(annualCapitalCharge),
    netPresentValue: round(netPresentValue),
    paybackYears,
    capitalOutlay: round(purchase.capitalOutlay),
    evScenarios,
    verdict,
    assumptions,
  }
}
