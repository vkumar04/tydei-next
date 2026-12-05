"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { logAudit } from "@/lib/audit"
import {
  invalidateContractAnalytics,
  invalidateFacilitiesAnalytics,
} from "@/lib/actions/analytics/_cache"
import { contractParticipatingFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { refreshContractMetricsWithFacility } from "@/lib/contracts/refresh-contract-metrics"
import {
  recomputeAccrualForContractWithFacility,
  type RecomputeAccrualResult,
} from "@/lib/contracts/recompute/accrual-engine"
import { isAccessDenied } from "@/lib/auth/access-denied"
import { readOnlyRefusal } from "@/lib/contracts/pending-review-result"
import type { SafeResult } from "@/lib/actions/safe-result"

export type { RecomputeAccrualResult } from "@/lib/contracts/recompute/accrual-engine"

export async function recomputeEarnedRebatesFromButton(
  contractId: string,
  options: { trigger: "recompute_button" },
): Promise<SafeResult<RecomputeAccrualResult>> {
  const session = await requireFacility()
  try {
    await requireCanMutate()
  } catch (err) {
    if (isAccessDenied(err)) return readOnlyRefusal(err.message)
    throw err
  }
  return {
    ok: true,
    data: await runRecompute(contractId, session.facility.id, session.user?.id, {
      trigger: options.trigger,
    }),
  }
}

export async function recomputeAccrualForContract(
  contractId: string,
  options?: { trigger?: "recompute_button" },
): Promise<RecomputeAccrualResult> {
  const session = await requireFacility()
  await requireCanMutate()
  return runRecompute(contractId, session.facility.id, session.user?.id, options)
}

async function runRecompute(
  contractId: string,
  facilityId: string,
  userId: string | undefined,
  options?: { trigger?: "recompute_button" },
): Promise<RecomputeAccrualResult> {
  const facility = { id: facilityId }
  try {
    await refreshContractMetricsWithFacility(contractId, facility.id)
  } catch (err) {
    console.error("[recomputeAccrualForContract] metrics refresh failed", err, {
      facilityId: facility.id,
      contractId,
    })
  }
  const result = await recomputeAccrualForContractWithFacility(contractId, facility.id)
  if (userId && options?.trigger === "recompute_button") {
    await logAudit({
      userId,
      action: "contract.accruals_recomputed",
      entityType: "contract",
      entityId: contractId,
      metadata: {
        trigger: "recompute_button",
        rowsDeleted: result.deleted,
        rowsInserted: result.inserted,
        sumEarned: result.sumEarned,
      },
    })
  }
  const links = await prisma.contract.findUnique({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { facilityId: true, contractFacilities: { select: { facilityId: true } } },
  })
  await invalidateContractAnalytics(contractId)
  await invalidateFacilitiesAnalytics([
    facility.id,
    ...(links ? contractParticipatingFacilityIds(links) : []),
  ])
  return result
}
