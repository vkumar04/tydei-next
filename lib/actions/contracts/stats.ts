"use server"

import { prisma } from "@/lib/db"
import { cacheLife, cacheTag } from "next/cache"
import { facilityAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { requireFacility } from "@/lib/actions/auth"
import { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import {
  facilityScopeClause,
  type FacilityScope,
} from "@/lib/actions/contracts-auth"
import { getCallerFacilityIds } from "@/lib/actions/facility-assignment"
import {
  CONTRACTS_HERO_EXPIRING_WINDOW_DAYS,
  countContractLifecycle,
  isExpiringWithin,
} from "@/lib/contracts/lifecycle-status"

export async function getContractStats(
  input: { facilityScope?: FacilityScope } = {},
) {
  const { facility } = await requireFacility()
  const scope: FacilityScope = input.facilityScope ?? "this"
  const accessibleFacilityIds =
    scope === "all" ? await getCallerFacilityIds() : undefined
  return computeContractStats(
    facility.id,
    scope,
    accessibleFacilityIds ?? null,
    floorToHour(new Date()),
  )
}

async function computeContractStats(
  facilityId: string,
  scope: FacilityScope,
  accessibleFacilityIdsOrNull: string[] | null,
  today: Date,
) {
  "use cache"
  cacheTag(
    facilityAnalyticsTag(facilityId),
    ...(accessibleFacilityIdsOrNull ?? []).map(facilityAnalyticsTag),
  )
  cacheLife("minutes")
  const accessibleFacilityIds = accessibleFacilityIdsOrNull ?? undefined
  const where = facilityScopeClause(scope, facilityId, accessibleFacilityIds)

  const startOfYear = new Date(today.getFullYear(), 0, 1)

  const rebateWhere: Prisma.RebateWhereInput = {
    payPeriodEnd: { gte: startOfYear, lte: today },
    contract: where,
    facilityId: accessibleFacilityIds
      ? { in: accessibleFacilityIds }
      : facilityId,
  }

  const [lifecycleRows, aggregates, rebateResult] = await Promise.all([
    prisma.contract.findMany({
      where,
      select: { status: true, effectiveDate: true, expirationDate: true },
    }),
    prisma.contract.aggregate({
      where,
      _sum: { totalValue: true, annualValue: true },
    }),
    prisma.rebate.aggregate({
      where: rebateWhere,
      _sum: { rebateEarned: true },
    }),
  ])

  const rows = lifecycleRows ?? []
  const lifecycle = countContractLifecycle(rows, today)
  const expiringSoon = rows.filter((row) =>
    isExpiringWithin(row, CONTRACTS_HERO_EXPIRING_WINDOW_DAYS, today),
  ).length

  const totalContracts = rows.length
  const activeContracts = lifecycle.active

  return serialize({
    totalContracts,
    activeContracts,
    expiringSoon,
    expiringSoonWindowDays: CONTRACTS_HERO_EXPIRING_WINDOW_DAYS,
    totalValue: Number(aggregates._sum.totalValue ?? 0),
    totalRebates: Number(rebateResult._sum?.rebateEarned ?? 0),
  })
}
