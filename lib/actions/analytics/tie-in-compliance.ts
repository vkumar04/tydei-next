"use server"

import { prisma } from "@/lib/db"
import { cacheLife, cacheTag } from "next/cache"
import {
  contractAnalyticsTag,
  facilityAnalyticsTag,
} from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { serialize } from "@/lib/serialize"
import {
  tieInAllOrNothing,
  tieInProportional,
} from "@/lib/contracts/tie-in-bundle-math"
import { requireContractScope } from "@/lib/actions/analytics/_scope"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import { selectBundleBaseRate } from "@/lib/contracts/bundle-base-rate"
import { buildUnionCategoryWhereClause } from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"

export interface TieInComplianceResult {
  mode: "all_or_nothing" | "proportional"
  members: Array<{
    name: string
    minimumSpend: number
    currentSpend: number
    metPct: number
  }>
  allOrNothing: ReturnType<typeof tieInAllOrNothing>
  proportional: ReturnType<typeof tieInProportional>
}

export async function getTieInCompliance(
  contractId: string,
  mode: "all_or_nothing" | "proportional" = "all_or_nothing",
): Promise<TieInComplianceResult> {
  return withTelemetry(
    "getTieInCompliance",
    { contractId, mode },
    async () => {
      try {
        return await _getTieInComplianceImpl(contractId, mode)
      } catch (err) {
        console.error("[getTieInCompliance]", err, { contractId, mode })
        throw new Error("Tie-in compliance is unavailable for this contract.")
      }
    },
  )
}

async function _getTieInComplianceImpl(
  contractId: string,
  mode: "all_or_nothing" | "proportional",
): Promise<TieInComplianceResult> {
  const scope = await requireContractScope(contractId)
  return computeTieInCompliance(
    contractId,
    scope.cogScopeFacilityIds,
    mode,
    floorToHour(new Date()),
  )
}

async function computeTieInCompliance(
  contractId: string,
  cogScopeFacilityIds: string[],
  mode: "all_or_nothing" | "proportional",
  now: Date,
): Promise<TieInComplianceResult> {
  "use cache"
  cacheTag(
    contractAnalyticsTag(contractId),
    ...cogScopeFacilityIds.map(facilityAnalyticsTag),
  )
  cacheLife("hours")

  const contract = await prisma.contract.findFirstOrThrow({
    where: { id: contractId },
    select: {
      vendorId: true,
      facilityId: true,
      effectiveDate: true,
      terms: {
        select: {
          termName: true,
          minimumPurchaseCommitment: true,
          appliesTo: true,
          categories: true,
          tiers: {
            select: { spendMin: true, rebateValue: true, rebateType: true },
            orderBy: { tierNumber: "desc" },
            take: 1,
          },
        },
      },
    },
  })

  const { start: twelveMonthsAgo, end: today } = getTrailing12MonthWindow(now)
  const cogCategoryUniverse = contract.facilityId
    ? await facilityCogCategoryUniverse(contract.facilityId)
    : []
  const unionCategoryWhere = buildUnionCategoryWhereClause(
    contract.terms.map((t) => ({
      appliesTo: t.appliesTo,
      categories: t.categories,
    })),
    cogCategoryUniverse,
  )
  const cog = await prisma.cOGRecord.aggregate({
    where: {
      facilityId: { in: cogScopeFacilityIds },
      vendorId: contract.vendorId,
      transactionDate: { gte: twelveMonthsAgo, lte: today },
      ...unionCategoryWhere,
    },
    _sum: { extendedPrice: true },
  })
  const totalSpend = Number(cog._sum.extendedPrice ?? 0)

  const terms = contract.terms
  const totalMin = terms.reduce(
    (acc, t) => acc + Number(t.minimumPurchaseCommitment ?? 0),
    0,
  )
  const members = terms.map((t) => {
    const min = Number(t.minimumPurchaseCommitment ?? 0)
    const share =
      totalMin > 0 ? min / totalMin : terms.length > 0 ? 1 / terms.length : 0
    return {
      name: t.termName,
      minimumSpend: min,
      currentSpend: totalSpend * share,
    }
  })

  const { baseRate, clamped, rawValue, rawDisplay } = selectBundleBaseRate(terms)
  if (clamped) {
    console.warn("[getTieInCompliance] clamping out-of-range top-tier rebate", {
      contractId,
      rawValue,
      asDisplay: rawDisplay,
      clamped: baseRate,
    })
  }

  const bundle = {
    baseRate,
    bonusRate: 1,
    acceleratorMultiplier: 1.5,
  }

  const allOrNothing = tieInAllOrNothing(members, bundle)
  const proportional = tieInProportional(
    members.map((m) => ({ ...m, weight: 1 / members.length })),
    baseRate,
  )

  const enrichedMembers = members.map((m) => ({
    name: m.name,
    minimumSpend: m.minimumSpend,
    currentSpend: m.currentSpend,
    metPct:
      m.minimumSpend > 0
        ? Math.min(100, (m.currentSpend / m.minimumSpend) * 100)
        : 100,
  }))

  return serialize({
    mode,
    members: enrichedMembers,
    allOrNothing,
    proportional,
  })
}
