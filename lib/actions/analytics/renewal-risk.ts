"use server"

import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { renewalRisk } from "@/lib/contracts/performance-metrics"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import { requireContractScope } from "@/lib/actions/analytics/_scope"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"

export async function getRenewalRisk(contractId: string) {
  return withTelemetry("getRenewalRisk", { contractId }, async () => {
    try {
      return await _getRenewalRiskImpl(contractId)
    } catch (err) {
      console.error("[getRenewalRisk]", err, { contractId })
      throw new Error("Renewal risk is unavailable for this contract.")
    }
  })
}

async function _getRenewalRiskImpl(contractId: string) {
  const scope = await requireContractScope(contractId)

  const contract = await prisma.contract.findFirstOrThrow({
    where: { id: contractId },
    select: {
      id: true,
      expirationDate: true,
      complianceRate: true,
      vendorId: true,
      additionalVendorIds: true,
      facilityId: true,
      annualValue: true,
      rebates: {
        select: {
          rebateEarned: true,
          payPeriodEnd: true,
        },
      },
      terms: {
        select: {
          termType: true,
          tiers: {
            select: { rebateValue: true },
            orderBy: { tierNumber: "desc" },
          },
        },
      },
    },
  })

  const openIssues = await prisma.alert.count({
    where: {
      contractId,
      facilityId: { in: scope.cogScopeFacilityIds },
      status: "new_alert",
    },
  })

  const riskVendorIds = contractVendorIds(contract)
  const variances =
    riskVendorIds.length > 0
      ? await prisma.invoiceLineItem.findMany({
          where: {
            invoice: {
              facilityId: { in: scope.cogScopeFacilityIds },
              vendorId: { in: riskVendorIds },
            },
            variancePercent: { not: null },
          },
          select: { variancePercent: true },
          orderBy: { createdAt: "desc" },
          take: 50,
        })
      : []
  const avgPriceVariance =
    variances.length > 0
      ? variances.reduce((acc, v) => acc + Math.abs(Number(v.variancePercent ?? 0)), 0) /
        variances.length
      : 0

  const projectedAnnualSpend = Number(contract.annualValue ?? 0)
  const ladderTerm = contract.terms.find((t) => hasSpendDollarTierLadder(t))
  const topRebateRaw = ladderTerm?.tiers[0]?.rebateValue
  const topRebatePct = topRebateRaw != null ? Number(topRebateRaw) : 0
  const maxPossibleRebate = projectedAnnualSpend * topRebatePct
  const earned = sumEarnedRebatesLifetime(contract.rebates)
  const rebateUtilization =
    maxPossibleRebate > 0
      ? Math.min(100, (earned / maxPossibleRebate) * 100)
      : 50

  const today = new Date()
  const expiry = new Date(contract.expirationDate)
  const daysRemaining = Math.max(
    0,
    Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)),
  )

  const result = renewalRisk({
    daysRemaining,
    compliancePct: Number(contract.complianceRate ?? 50),
    avgPriceVariancePct: avgPriceVariance,
    avgResponseTimeHours: 8,
    rebateUtilizationPct: rebateUtilization,
    openIssues,
  })

  return serialize(result)
}
