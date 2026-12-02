"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { loadTermOpenWindowSpend } from "@/lib/contracts/open-period-projection"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import type { TermType } from "@/lib/generated/prisma/client"
import {
  buildThresholdOpportunity,
  sortThresholdOpportunities,
  type ThresholdOpportunity,
} from "@/lib/rebate-optimizer/threshold-opportunities"

export type { ThresholdOpportunity } from "@/lib/rebate-optimizer/threshold-opportunities"

const THRESHOLD_TERM_TYPES: TermType[] = ["compliance_rebate", "market_share"]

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
            termType: { in: THRESHOLD_TERM_TYPES },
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
            OR: [
              { termType: { in: THRESHOLD_TERM_TYPES }, tiers: { some: {} } },
              { termType: "carve_out" },
            ],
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
            growthOnly: true,
            spendBaseline: true,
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

    const universeByFacilitySet = new Map<string, Promise<string[]>>()
    const categoryUniverse = (facilityIds: readonly string[]) => {
      const key = [...facilityIds].sort().join(",")
      let universe = universeByFacilitySet.get(key)
      if (!universe) {
        universe = facilityCogCategoryUniverse(facilityIds)
        universeByFacilitySet.set(key, universe)
      }
      return universe
    }

    const perContract = await Promise.all(
      contracts.map(async (c) => {
        const facilityIds = contractAccrualFacilityIds(c, facility.id)
        const thresholdTerms = c.terms.filter((t) => THRESHOLD_TERM_TYPES.includes(t.termType))
        const paysOnSpend = thresholdTerms.some(
          (t) =>
            t.termType === "market_share" &&
            t.tiers.some((tier) => tier.rebateType !== "fixed_rebate"),
        )
        const [cogCategoryUniverse, carveOutExclusion] = await Promise.all([
          categoryUniverse(facilityIds),
          paysOnSpend ? loadCarveOutSpendExclusion(c.id, c.terms) : Promise.resolve(null),
        ])
        const rows = await Promise.all(
          thresholdTerms.map(async (t) => {
            const raw = t.termType === "market_share" ? c.currentMarketShare : c.complianceRate
            if (raw === null) return null
            const openWindow = await loadTermOpenWindowSpend({
              contract: c,
              term: t,
              facilityIds,
              cogCategoryUniverse,
              carveOutExclusion: t.termType === "market_share" ? carveOutExclusion : null,
              asOf,
            })
            return buildThresholdOpportunity({
              contract: { id: c.id, name: c.name, vendorName: c.vendor.name },
              term: t,
              metricValue: Number(raw),
              openWindow,
              asOf,
            })
          }),
        )
        return rows.filter((r): r is ThresholdOpportunity => r !== null)
      }),
    )

    return serialize(sortThresholdOpportunities(perContract.flat()))
  } catch (err) {
    console.error("[getThresholdOpportunities]", err)
    throw err
  }
}
