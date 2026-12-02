"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { calculateRenewalRisk, type RenewalRiskResult } from "@/lib/contracts/performance"
import {
  computeContractUtilization,
  type ContractUtilization,
} from "@/lib/contracts/contract-utilization"

export async function getContractPerformance(contractId: string): Promise<{
  utilization: ContractUtilization | null
  renewalRisk: RenewalRiskResult | null
}> {
  try {
    const { facility } = await requireFacility()
    const contract = await prisma.contract.findFirst({
      where: {
        id: contractId,
        OR: [
          { facilityId: facility.id },
          { contractFacilities: { some: { facilityId: facility.id } } },
        ],
      },
      include: {
        contractFacilities: { select: { facilityId: true } },
        productCategory: { select: { name: true } },
        terms: {
          include: { tiers: { orderBy: { tierNumber: "asc" } } },
          orderBy: { createdAt: "asc" },
        },
      },
    })
    if (!contract) return { utilization: null, renewalRisk: null }
    const { utilization, actualSpend } = await computeContractUtilization(
      contract,
      facility.id,
      new Date(),
    )

    const renewalRisk: RenewalRiskResult | null = contract.expirationDate
      ? calculateRenewalRisk({
          daysRemaining: Math.max(
            0,
            Math.ceil(
              (contract.expirationDate.getTime() - Date.now()) /
                (1000 * 60 * 60 * 24),
            ),
          ),
          compliancePct: Number(contract.complianceRate ?? 100),
          avgPriceVariancePct: 0,
          avgResponseTimeHours: 0,
          rebateUtilizationPct:
            utilization && actualSpend > 0 ? utilization.utilizationPct : 100,
          openIssues: 0,
        })
      : null

    return serialize({ utilization, renewalRisk })
  } catch (err) {
    console.error("[getContractPerformance]", err, { contractId })
    throw err
  }
}
