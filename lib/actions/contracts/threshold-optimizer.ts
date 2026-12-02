"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { loadTermOpenWindowSpend } from "@/lib/contracts/open-period-projection"
import {
  buildThresholdOpportunity,
  sortThresholdOpportunities,
  type ThresholdOpportunity,
} from "@/lib/rebate-optimizer/threshold-opportunities"

export type { ThresholdOpportunity } from "@/lib/rebate-optimizer/threshold-opportunities"

export async function getThresholdOpportunities(): Promise<ThresholdOpportunity[]> {
  try {
    const { facility } = await requireFacility()
    const asOf = new Date()
    const contracts = await prisma.contract.findMany({
      where: {
        ...contractsOwnedByFacility(facility.id),
        ...inForceContractWhere(asOf),
        terms: {
          some: {
            termType: { in: ["compliance_rebate", "market_share"] },
            tiers: { some: {} },
          },
        },
      },
      select: {
        id: true,
        name: true,
        facilityId: true,
        effectiveDate: true,
        expirationDate: true,
        complianceRate: true,
        currentMarketShare: true,
        vendor: { select: { name: true } },
        contractFacilities: { select: { facilityId: true } },
        terms: {
          where: {
            termType: { in: ["compliance_rebate", "market_share"] },
            tiers: { some: {} },
          },
          select: {
            id: true,
            termName: true,
            termType: true,
            evaluationPeriod: true,
            effectiveStart: true,
            effectiveEnd: true,
            appliesTo: true,
            categories: true,
            tiers: {
              orderBy: { tierNumber: "asc" },
              select: {
                tierNumber: true,
                spendMin: true,
                rebateValue: true,
                rebateType: true,
              },
            },
          },
        },
      },
    })

    const result: ThresholdOpportunity[] = []
    for (const c of contracts) {
      const facilityIds = contractAccrualFacilityIds(c, facility.id)
      const cogCategoryUniverse = await facilityCogCategoryUniverse(facilityIds)
      for (const t of c.terms) {
        const raw = t.termType === "market_share" ? c.currentMarketShare : c.complianceRate
        if (raw === null) continue
        const openWindow = await loadTermOpenWindowSpend({
          contract: c,
          term: t,
          facilityIds,
          cogCategoryUniverse,
          carveOutExclusion: null,
          asOf,
        })
        const opportunity = buildThresholdOpportunity({
          contract: { id: c.id, name: c.name, vendorName: c.vendor.name },
          term: t,
          metricValue: Number(raw),
          openWindowMatchedSpend: openWindow.qualifying,
        })
        if (opportunity) result.push(opportunity)
      }
    }

    return serialize(sortThresholdOpportunities(result))
  } catch (err) {
    console.error("[getThresholdOpportunities]", err)
    throw err
  }
}
