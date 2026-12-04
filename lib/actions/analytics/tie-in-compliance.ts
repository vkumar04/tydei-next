"use server"

import { prisma } from "@/lib/db"
import { cacheLife, cacheTag } from "next/cache"
import {
  contractAnalyticsTag,
  facilityAnalyticsTag,
} from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { serialize } from "@/lib/serialize"
import { requireContractScope } from "@/lib/actions/analytics/_scope"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import {
  loadContractOpenPeriodProjection,
  loadTermOpenWindowSpend,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { isThresholdTermType } from "@/lib/contracts/threshold-tier-payout"
import {
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import {
  tieInMemberCompliance,
  type TieInComplianceSummary,
} from "@/lib/contracts/tie-in-member-compliance"

export interface TieInComplianceResult extends TieInComplianceSummary {
  mode: "all_or_nothing" | "proportional"
  projectedRebate: number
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
    scope.kind === "facility" ? scope.facilityId : null,
    scope.cogScopeFacilityIds,
    mode,
    floorToHour(new Date()),
  )
}

async function computeTieInCompliance(
  contractId: string,
  callerFacilityId: string | null,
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
    include: {
      terms: { include: { tiers: true }, orderBy: { createdAt: "asc" } },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
    },
  })

  const projection = await loadContractOpenPeriodProjection(
    contract,
    callerFacilityId,
    now,
  )

  const spendFacilityIds = callerFacilityId
    ? contractAccrualFacilityIds(contract, callerFacilityId)
    : contractParticipatingFacilityIds(contract)
  const [cogCategoryUniverse, carveOutExclusion] = await Promise.all([
    facilityCogCategoryUniverse(spendFacilityIds),
    loadCarveOutSpendExclusion(contract.id, contract.terms),
  ])
  const members = await Promise.all(
    contract.terms.map(async (t) => {
      const state = openPeriodTermState(projection, t.id)
      const window = state
        ? {
            open: true,
            periodStart: state.periodStart,
            periodEnd: state.periodEnd,
            qualifying: state.qualifyingSpend,
          }
        : await loadTermOpenWindowSpend({
            contract,
            term: t,
            facilityIds: spendFacilityIds,
            cogCategoryUniverse,
            carveOutExclusion,
            thresholdContractCategoryName: isThresholdTermType(t.termType)
              ? (contract.productCategory?.name ?? null)
              : undefined,
            asOf: now,
          })
      return {
        name: t.termName,
        minimumSpend: Number(t.minimumPurchaseCommitment ?? 0),
        open:
          window.open && window.periodStart && window.periodEnd
            ? {
                periodStart: window.periodStart,
                periodEnd: window.periodEnd,
                qualifyingSpend: window.qualifying,
              }
            : null,
      }
    }),
  )
  const summary = tieInMemberCompliance(members)

  return serialize({
    mode,
    ...summary,
    projectedRebate: projection.projected,
  })
}
