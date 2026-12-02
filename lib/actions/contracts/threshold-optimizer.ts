"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  latestFeedDateFor,
  loadFacilityFeedDates,
} from "@/lib/contracts/facility-feed-freshness"
import { mapInBatchesSettled } from "@/lib/utils/map-in-batches"
import {
  sortThresholdOpportunities,
  type ThresholdOpportunity,
} from "@/lib/rebate-optimizer/threshold-opportunities"
import { THRESHOLD_TERM_TYPES } from "@/lib/contracts/threshold-tier-payout"
import {
  loadContractThresholdOpportunities,
  thresholdOptimizerContractSelect,
} from "@/lib/rebate-optimizer/threshold-opportunity-loader"

export type { ThresholdOpportunity } from "@/lib/rebate-optimizer/threshold-opportunities"

const THRESHOLD_OPTIMIZER_CONCURRENCY = 4

export async function getThresholdOpportunities(): Promise<ThresholdOpportunity[]> {
  let facilityId: string | null = null
  try {
    const { facility } = await requireFacility()
    facilityId = facility.id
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
      select: thresholdOptimizerContractSelect,
    })

    const universeByFacilitySet = new Map<string, Promise<string[]>>()
    const cogCategoryUniverse = (facilityIds: readonly string[]) => {
      const key = [...facilityIds].sort().join(",")
      let universe = universeByFacilitySet.get(key)
      if (!universe) {
        universe = facilityCogCategoryUniverse(facilityIds)
        universeByFacilitySet.set(key, universe)
      }
      return universe
    }
    const facilityIdsByContract = new Map(
      contracts.map((c) => [c.id, contractAccrualFacilityIds(c, facility.id)]),
    )
    const feedDates = await loadFacilityFeedDates(
      [...facilityIdsByContract.values()].flat(),
      asOf,
    )

    const settled = await mapInBatchesSettled(contracts, THRESHOLD_OPTIMIZER_CONCURRENCY, (c) =>
      loadContractThresholdOpportunities({
        contract: c,
        callerFacilityId: facility.id,
        asOf,
        latestFeedDate: latestFeedDateFor(feedDates, facilityIdsByContract.get(c.id) ?? []),
        cogCategoryUniverse,
      }),
    )
    const rows: ThresholdOpportunity[] = []
    for (const r of settled) {
      if (r.ok) {
        rows.push(...r.value)
        continue
      }
      console.error("[getThresholdOpportunities]", r.error, {
        facilityId: facility.id,
        contractId: r.item.id,
      })
    }

    return serialize(sortThresholdOpportunities(rows))
  } catch (err) {
    console.error("[getThresholdOpportunities]", err, { facilityId })
    throw err
  }
}
