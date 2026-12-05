import type { NormalizedCapitalLineItem } from "@/lib/contracts/capital-line-items"
import {
  EMPTY_REBATE_CAPITAL_SPLIT,
  type RebateCapitalSplit,
} from "@/lib/contracts/rebate-capital-filter"

export interface ContractCapitalScheduleRow {
  periodNumber: number
  periodDate: string
  openingBalance: number
  interestCharge: number
  principalDue: number
  amortizationDue: number
  closingBalance: number
  rebateAppliedThisPeriod: number
}

export interface ContractCapitalScheduleResult {
  hasSchedule: boolean
  capitalCost: number
  downPayment: number
  financedPrincipal: number
  interestRate: number
  termMonths: number
  period: "monthly" | "quarterly" | "semi_annual" | "annual"
  schedule: ContractCapitalScheduleRow[]
  elapsedPeriods: number
  remainingBalance: number
  paidToDate: number
  rebateAppliedToCapital: number
  rebateCapitalSplit: RebateCapitalSplit
  paymentsAppliedToCapital: number
  projectedEndOfTermBalance: number | null
  contractType: string
  minAnnualPurchase: number | null
  minAnnualPurchaseSource: "commitment" | "baseline" | null
  minAnnualPurchaseCommitmentCount: number
  minAnnualPace: {
    projectedAnnualSpend: number
    onPaceToMeet: boolean
    monthlySpendNeeded: number
  } | null
  rolling12Spend: number
  currentTierPercent: number
  monthsRemaining: number
  capitalLineItems: NormalizedCapitalLineItem[]
  linkedCapitalContract: { id: string; name: string } | null
  linkedTieInCount: number
}

export interface ContractCapitalProjection {
  hasProjection: boolean
  monthlyPaydownRun: number
  projectedMonthsToPayoff: number | null
  projectedEndOfTermBalance: number
  termMonthsRemaining: number
  paidOffBeforeTermEnd: boolean
  remainingBalance: number
}

export function emptyCapitalScheduleResult(
  contractType: string,
): ContractCapitalScheduleResult {
  return {
    hasSchedule: false,
    capitalCost: 0,
    downPayment: 0,
    financedPrincipal: 0,
    interestRate: 0,
    termMonths: 0,
    period: "monthly",
    schedule: [],
    elapsedPeriods: 0,
    remainingBalance: 0,
    paidToDate: 0,
    rebateAppliedToCapital: 0,
    rebateCapitalSplit: { ...EMPTY_REBATE_CAPITAL_SPLIT },
    paymentsAppliedToCapital: 0,
    projectedEndOfTermBalance: null,
    contractType,
    minAnnualPurchase: null,
    minAnnualPurchaseSource: null,
    minAnnualPurchaseCommitmentCount: 0,
    minAnnualPace: null,
    rolling12Spend: 0,
    currentTierPercent: 0,
    monthsRemaining: 0,
    capitalLineItems: [],
    linkedCapitalContract: null,
    linkedTieInCount: 0,
  }
}

export interface AmortizationCardFigures {
  remainingBalance: number
  paidToDate: number
  balanceDue: number
  rebateAppliedToCapital: number | null
  projectedEndOfTermBalance: number | null
}

export function amortizationCardFigures(
  data: Pick<
    ContractCapitalScheduleResult,
    | "capitalCost"
    | "financedPrincipal"
    | "remainingBalance"
    | "paidToDate"
    | "rebateAppliedToCapital"
    | "paymentsAppliedToCapital"
    | "projectedEndOfTermBalance"
    | "linkedCapitalContract"
  >,
): AmortizationCardFigures {
  if (data.linkedCapitalContract) {
    return {
      remainingBalance: Math.max(0, data.financedPrincipal - data.paymentsAppliedToCapital),
      paidToDate: data.paymentsAppliedToCapital,
      balanceDue: Math.max(0, data.capitalCost - data.paymentsAppliedToCapital),
      rebateAppliedToCapital: null,
      projectedEndOfTermBalance: null,
    }
  }
  return {
    remainingBalance: data.remainingBalance,
    paidToDate: data.paidToDate,
    balanceDue: Math.max(
      0,
      data.capitalCost - data.rebateAppliedToCapital - data.paymentsAppliedToCapital,
    ),
    rebateAppliedToCapital: data.rebateAppliedToCapital,
    projectedEndOfTermBalance: data.projectedEndOfTermBalance ?? data.remainingBalance,
  }
}
