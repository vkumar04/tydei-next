import { prisma } from "@/lib/db"
import { VOID_STATUS } from "@/lib/invoices/status"
import {
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { computeContractUtilization } from "@/lib/contracts/contract-utilization"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import { MS_PER_DAY } from "@/lib/contracts/tier-reach"
import { invoiceDivisionVisibleWhere } from "@/lib/actions/contracts-vendor-auth"

export const RENEWAL_RISK_WEIGHTS = {
  daysToExpiration: 0.2,
  compliance: 0.25,
  priceVariance: 0.2,
  rebateUtilization: 0.1,
  issues: 0.1,
} as const

const RETIRED_RESPONSIVENESS_WEIGHT = 0.15
const RETIRED_RESPONSIVENESS_POINTS = (8 / 24) * 100 * RETIRED_RESPONSIVENESS_WEIGHT

function rescaledCutoff(legacyCutoff: number): number {
  return (legacyCutoff - RETIRED_RESPONSIVENESS_POINTS) / (1 - RETIRED_RESPONSIVENESS_WEIGHT)
}

export const RENEWAL_RISK_MEDIUM_AT = rescaledCutoff(30)
export const RENEWAL_RISK_HIGH_AT = rescaledCutoff(60)

export const RENEWAL_RISK_VARIANCE_SAMPLE = 50

export interface RenewalRiskInput {
  daysRemaining: number
  compliancePct?: number
  avgPriceVariancePct: number
  rebateUtilizationPct?: number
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
  const daysScore =
    input.daysRemaining < 30
      ? 100
      : input.daysRemaining < 60
        ? 75
        : input.daysRemaining < 90
          ? 50
          : 25
  const weighted: Array<[RenewalRiskInputKey, number, number]> = [
    ["daysToExpiration", daysScore, w.daysToExpiration],
  ]
  if (input.compliancePct !== undefined && Number.isFinite(input.compliancePct)) {
    weighted.push(["compliance", 100 - clampPct(input.compliancePct), w.compliance])
  }
  weighted.push([
    "priceVariance",
    Math.min(Math.abs(input.avgPriceVariancePct) * 10, 100),
    w.priceVariance,
  ])
  if (input.rebateUtilizationPct !== undefined && Number.isFinite(input.rebateUtilizationPct)) {
    weighted.push([
      "rebateUtilization",
      100 - clampPct(input.rebateUtilizationPct),
      w.rebateUtilization,
    ])
  }
  weighted.push(["issues", Math.min(input.openIssues * 10, 100), w.issues])
  const totalWeight = weighted.reduce((s, [, , weight]) => s + weight, 0)
  const riskScore =
    weighted.reduce((s, [, score, weight]) => s + score * weight, 0) / totalWeight
  const riskLevel: RenewalRiskResult["riskLevel"] =
    riskScore < RENEWAL_RISK_MEDIUM_AT ? "low" : riskScore < RENEWAL_RISK_HIGH_AT ? "medium" : "high"
  return {
    riskScore,
    riskLevel,
    inputs: weighted.map(([key, , weight]) => ({ key, weight: weight / totalWeight })),
  }
}

export async function loadContractRenewalRisk(
  contract: AccrualContract,
  options: {
    callerFacilityId: string | null
    asOf: Date
    lastClosedUtilizationPct?: number | null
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
