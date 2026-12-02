"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import {
  loadContractRenewalRisk,
  type RenewalRiskResult,
} from "@/lib/contracts/renewal-risk"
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
    const asOf = new Date()
    const { utilization, lastClosedUtilizationPct } = await computeContractUtilization(
      contract,
      facility.id,
      asOf,
    )
    const renewalRisk = await loadContractRenewalRisk(contract, {
      callerFacilityId: facility.id,
      asOf,
      lastClosedUtilizationPct,
    })

    return serialize({ utilization, renewalRisk })
  } catch (err) {
    console.error("[getContractPerformance]", err, { contractId })
    throw err
  }
}
