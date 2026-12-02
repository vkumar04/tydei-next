import { prisma } from "@/lib/db"
import {
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { computeContractUtilization } from "@/lib/contracts/contract-utilization"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import { MS_PER_DAY } from "@/lib/contracts/tier-reach"

export const RENEWAL_RISK_WEIGHTS = {
  daysToExpiration: 0.2,
  compliance: 0.25,
  priceVariance: 0.2,
  responsiveness: 0.15,
  rebateUtilization: 0.1,
  issues: 0.1,
} as const

export const RENEWAL_RISK_VARIANCE_SAMPLE = 50

export interface RenewalRiskInput {
  daysRemaining: number
  compliancePct?: number
  avgPriceVariancePct: number
  avgResponseTimeHours?: number
  rebateUtilizationPct?: number
  openIssues: number
}

export interface RenewalRiskResult {
  riskScore: number
  riskLevel: "low" | "medium" | "high"
}

export function calculateRenewalRisk(input: RenewalRiskInput): RenewalRiskResult {
  const w = RENEWAL_RISK_WEIGHTS
  const daysScore =
    input.daysRemaining < 30
      ? 100
      : input.daysRemaining < 60
        ? 75
        : input.daysRemaining < 90
          ? 50
          : 25
  const weighted: Array<[number, number]> = [
    [daysScore, w.daysToExpiration],
    [Math.min(Math.abs(input.avgPriceVariancePct) * 10, 100), w.priceVariance],
    [Math.min(input.openIssues * 10, 100), w.issues],
  ]
  if (input.compliancePct !== undefined) {
    weighted.push([100 - input.compliancePct, w.compliance])
  }
  if (input.avgResponseTimeHours !== undefined) {
    weighted.push([Math.min((input.avgResponseTimeHours / 24) * 100, 100), w.responsiveness])
  }
  if (input.rebateUtilizationPct !== undefined) {
    weighted.push([100 - input.rebateUtilizationPct, w.rebateUtilization])
  }
  const totalWeight = weighted.reduce((s, [, weight]) => s + weight, 0)
  const riskScore = weighted.reduce((s, [score, weight]) => s + score * weight, 0) / totalWeight
  const riskLevel: RenewalRiskResult["riskLevel"] =
    riskScore < 30 ? "low" : riskScore < 60 ? "medium" : "high"
  return { riskScore, riskLevel }
}

export async function loadContractRenewalRisk(
  contract: AccrualContract,
  options: {
    callerFacilityId: string | null
    asOf: Date
    lastClosedUtilizationPct?: number | null
  },
): Promise<RenewalRiskResult> {
  const { callerFacilityId, asOf } = options
  const facilityIds = callerFacilityId
    ? contractAccrualFacilityIds(contract, callerFacilityId)
    : contractParticipatingFacilityIds(contract)
  const vendorIds = contractVendorIds(contract)
  const [openIssues, variances, lastClosedUtilizationPct] = await Promise.all([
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
            invoice: { facilityId: { in: facilityIds }, vendorId: { in: vendorIds } },
            variancePercent: { not: null },
          },
          select: { variancePercent: true },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          take: RENEWAL_RISK_VARIANCE_SAMPLE,
        })
      : Promise.resolve([] as Array<{ variancePercent: unknown }>),
    options.lastClosedUtilizationPct !== undefined
      ? Promise.resolve(options.lastClosedUtilizationPct)
      : computeContractUtilization(contract, callerFacilityId, asOf).then(
          (r) => r.lastClosedUtilizationPct,
        ),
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
    compliancePct: contract.complianceRate != null ? Number(contract.complianceRate) : undefined,
    avgPriceVariancePct,
    rebateUtilizationPct: lastClosedUtilizationPct ?? undefined,
    openIssues,
  })
}
