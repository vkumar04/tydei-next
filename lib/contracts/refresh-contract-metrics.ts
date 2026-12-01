import { prisma } from "@/lib/db"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { computeContractMetricsWithFacility } from "@/lib/contracts/contract-metrics"

export interface RefreshContractMetricsResult {
  contractId: string
  complianceRate: number | null
  currentMarketShare: number | null
  annualValue: number | null
  cogRowsConsidered: number
  changed: boolean
}

export async function refreshContractMetricsWithFacility(
  contractId: string,
  facilityId: string,
): Promise<RefreshContractMetricsResult> {
  try {
    const contract = await prisma.contract.findFirstOrThrow({
      where: contractOwnershipWhere(contractId, facilityId),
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

    const metrics = await computeContractMetricsWithFacility({ contractId }, facilityId)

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
      await prisma.contract.update({
        where: contractOwnershipWhere(contractId, facilityId),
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
    console.error("[refreshContractMetricsWithFacility]", err, {
      facilityId,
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
