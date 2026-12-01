"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { computeContractMetrics } from "@/lib/actions/contracts/derived-metrics"

export interface RefreshContractMetricsResult {
  contractId: string
  complianceRate: number | null
  currentMarketShare: number | null
  annualValue: number | null
  cogRowsConsidered: number
  changed: boolean
}

export async function refreshContractMetrics(
  contractId: string,
): Promise<RefreshContractMetricsResult> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  try {
    const contract = await prisma.contract.findFirstOrThrow({
      where: contractOwnershipWhere(contractId, facility.id),
      select: {
        id: true,
        totalValue: true,
        annualValue: true,
        effectiveDate: true,
        expirationDate: true,
        complianceRate: true,
        currentMarketShare: true,
      },
    })

    const metrics = await computeContractMetrics({ contractId })

    const totalValue = Number(contract.totalValue)
    const yearsMs =
      contract.expirationDate.getTime() - contract.effectiveDate.getTime()
    const years = Math.max(yearsMs / (1000 * 60 * 60 * 24 * 365.25), 1)
    let derivedAnnualValue: number | null = null
    if (totalValue > 0) {
      derivedAnnualValue = Math.round(totalValue / years)
    }

    const before = {
      complianceRate:
        contract.complianceRate == null ? null : Number(contract.complianceRate),
      currentMarketShare:
        contract.currentMarketShare == null
          ? null
          : Number(contract.currentMarketShare),
      annualValue:
        contract.annualValue == null ? null : Number(contract.annualValue),
    }

    const after = {
      complianceRate: metrics.complianceRate ?? before.complianceRate,
      currentMarketShare:
        metrics.currentMarketShare ?? before.currentMarketShare,
      annualValue: reconcileAnnualValue(before.annualValue, derivedAnnualValue),
    }

    const changed =
      before.complianceRate !== after.complianceRate ||
      before.currentMarketShare !== after.currentMarketShare ||
      before.annualValue !== after.annualValue

    if (changed) {
      // auth-scope-scanner-skip: contractOwnershipWhere already ran on
      // the findFirstOrThrow above; this update is the gated mutation.
      await prisma.contract.update({
        where: { id: contractId },
        data: {
          complianceRate: after.complianceRate,
          currentMarketShare: after.currentMarketShare,
          ...(after.annualValue != null
            ? { annualValue: after.annualValue }
            : {}),
        },
      })
    }

    return {
      contractId,
      complianceRate: after.complianceRate,
      currentMarketShare: after.currentMarketShare,
      annualValue: after.annualValue,
      cogRowsConsidered: metrics.cogRowsTotal,
      changed,
    }
  } catch (err) {
    console.error("[refreshContractMetrics]", err, {
      facilityId: facility.id,
      contractId,
    })
    throw err
  }
}

function reconcileAnnualValue(
  stored: number | null,
  derived: number | null,
): number | null {
  if (derived == null) return stored
  if (stored == null) return derived
  return Math.abs(stored - derived) / Math.max(1, derived) > 0.25
    ? derived
    : stored
}
