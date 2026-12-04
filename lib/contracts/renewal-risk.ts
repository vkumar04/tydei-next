import { prisma } from "@/lib/db"
import { VOID_STATUS } from "@/lib/invoices/status"
import {
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import { MS_PER_DAY } from "@/lib/contracts/tier-reach"
import { invoiceDivisionVisibleWhere } from "@/lib/actions/contracts-vendor-auth"

export const RENEWAL_RISK_WEIGHTS = {
  daysToExpiration: 0.2,
  compliance: 0.25,
  priceVariance: 0.2,
  responsiveness: 0.15,
  rebateUtilization: 0.1,
  issues: 0.1,
} as const

export const RENEWAL_RISK_MEDIUM_AT = 30
export const RENEWAL_RISK_HIGH_AT = 60

export const RENEWAL_RISK_VARIANCE_SAMPLE = 50

export const RENEWAL_RISK_DEFAULT_COMPLIANCE_PCT = 50
export const RENEWAL_RISK_DEFAULT_RESPONSE_HOURS = 8
export const RENEWAL_RISK_UNKNOWN_UTILIZATION_PCT = 50

export interface RenewalRiskInput {
  daysRemaining: number
  compliancePct: number
  avgPriceVariancePct: number
  avgResponseTimeHours: number
  rebateUtilizationPct: number
  openIssues: number
}

export interface RenewalRiskVendorScope {
  vendorId: string
  divisionIds: string[] | undefined
}

export type RenewalRiskInputKey = keyof typeof RENEWAL_RISK_WEIGHTS

export interface RenewalRiskInputWeight {
  key: RenewalRiskInputKey
  weight: number
}

export interface RenewalRiskResult {
  riskScore: number
  riskLevel: "low" | "medium" | "high"
  inputs: RenewalRiskInputWeight[]
}

function clampPct(value: number): number {
  return Math.min(100, Math.max(0, value))
}

export function calculateRenewalRisk(input: RenewalRiskInput): RenewalRiskResult {
  const w = RENEWAL_RISK_WEIGHTS
  const scores: Record<RenewalRiskInputKey, number> = {
    daysToExpiration:
      input.daysRemaining < 30
        ? 100
        : input.daysRemaining < 60
          ? 75
          : input.daysRemaining < 90
            ? 50
            : 25,
    compliance: 100 - clampPct(input.compliancePct),
    priceVariance: Math.min(Math.abs(input.avgPriceVariancePct) * 10, 100),
    responsiveness: Math.min((input.avgResponseTimeHours / 24) * 100, 100),
    rebateUtilization: 100 - clampPct(input.rebateUtilizationPct),
    issues: Math.min(input.openIssues * 10, 100),
  }
  const keys = Object.keys(w) as RenewalRiskInputKey[]
  const riskScore = keys.reduce((s, k) => s + scores[k] * w[k], 0)
  const riskLevel: RenewalRiskResult["riskLevel"] =
    riskScore < RENEWAL_RISK_MEDIUM_AT ? "low" : riskScore < RENEWAL_RISK_HIGH_AT ? "medium" : "high"
  return {
    riskScore,
    riskLevel,
    inputs: keys.map((key) => ({ key, weight: w[key] })),
  }
}

export function lifetimeRebateUtilizationPct(
  contract: Pick<AccrualContract, "annualValue" | "terms">,
  lifetimeEarned: number,
): number {
  const ladderTerm = contract.terms.find((t) => hasSpendDollarTierLadder(t))
  const topTier = ladderTerm
    ? [...ladderTerm.tiers].sort((a, b) => b.tierNumber - a.tierNumber)[0]
    : undefined
  const topRebatePct =
    topTier && topTier.rebateType === "percent_of_spend" ? Number(topTier.rebateValue) : 0
  const maxPossibleRebate = Number(contract.annualValue ?? 0) * topRebatePct
  return maxPossibleRebate > 0
    ? Math.min(100, (lifetimeEarned / maxPossibleRebate) * 100)
    : RENEWAL_RISK_UNKNOWN_UTILIZATION_PCT
}

export async function loadContractRenewalRisk(
  contract: AccrualContract,
  options: {
    callerFacilityId: string | null
    asOf: Date
    vendorScope?: RenewalRiskVendorScope
  },
): Promise<RenewalRiskResult> {
  const { callerFacilityId, asOf, vendorScope } = options
  const facilityIds = callerFacilityId
    ? contractAccrualFacilityIds(contract, callerFacilityId)
    : contractParticipatingFacilityIds(contract)
  const vendorIds = vendorScope
    ? contractVendorIds(contract).filter((id) => id === vendorScope.vendorId)
    : contractVendorIds(contract)
  const [openIssues, variances, rebates] = await Promise.all([
    facilityIds.length > 0
      ? prisma.alert.count({
          where: {
            contractId: contract.id,
            facilityId: { in: facilityIds },
            portalType: "facility",
            status: "new_alert",
          },
        })
      : Promise.resolve(0),
    facilityIds.length > 0 && vendorIds.length > 0
      ? prisma.invoiceLineItem.findMany({
          where: {
            invoice: {
              facilityId: { in: facilityIds },
              vendorId: { in: vendorIds },
              status: { not: VOID_STATUS },
              ...(vendorScope
                ? invoiceDivisionVisibleWhere(vendorScope.vendorId, vendorScope.divisionIds)
                : {}),
            },
            variancePercent: { not: null },
          },
          select: { variancePercent: true },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          take: RENEWAL_RISK_VARIANCE_SAMPLE,
        })
      : Promise.resolve([] as Array<{ variancePercent: unknown }>),
    prisma.rebate.findMany({
      where: { contractId: contract.id },
      select: { rebateEarned: true, payPeriodEnd: true },
    }),
  ])
  const avgPriceVariancePct =
    variances.length > 0
      ? variances.reduce((s, v) => s + Math.abs(Number(v.variancePercent ?? 0)), 0) /
        variances.length
      : 0
  return calculateRenewalRisk({
    daysRemaining: Math.max(
      0,
      Math.ceil((contract.expirationDate.getTime() - asOf.getTime()) / MS_PER_DAY),
    ),
    compliancePct: Number(contract.complianceRate ?? RENEWAL_RISK_DEFAULT_COMPLIANCE_PCT),
    avgPriceVariancePct,
    avgResponseTimeHours: RENEWAL_RISK_DEFAULT_RESPONSE_HOURS,
    rebateUtilizationPct: lifetimeRebateUtilizationPct(
      contract,
      sumEarnedRebatesLifetime(rebates, asOf),
    ),
    openIssues,
  })
}
