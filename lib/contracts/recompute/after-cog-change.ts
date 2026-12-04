import { prisma } from "@/lib/db"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import {
  contractsOwnedByFacilities,
  contractsOwnedByFacility,
} from "@/lib/actions/contracts-auth"
import type { Prisma } from "@/lib/generated/prisma/client"
import { contractParticipatingFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { RECOMPUTE_FAILURE_REASON } from "@/lib/contracts/recompute/failure-reason"

export interface AccrualRecomputeFailure {
  step: string
  reason: string
  contractId?: string
}

export interface AccrualRecomputeReport {
  recomputedContractIds: string[]
  affectedFacilityIds: string[]
  failures: AccrualRecomputeFailure[]
}


export async function recomputeAccrualsAfterCogChange(
  facilityIdOrIds: string | readonly string[],
  vendorIds: Iterable<string | null | undefined>,
  options: {
    includeContractIds?: readonly string[]
    excludeContractIds?: readonly string[]
    onlyContractIds?: readonly string[]
    refreshMetrics?: boolean
  } = {},
): Promise<AccrualRecomputeReport> {
  const facilityIds = [
    ...new Set(typeof facilityIdOrIds === "string" ? [facilityIdOrIds] : facilityIdOrIds),
  ]
  const ids = [...new Set([...vendorIds].filter((v): v is string => !!v))]
  const includeIds = [...new Set(options.includeContractIds ?? [])]
  const excludeIds = new Set(options.excludeContractIds ?? [])
  const onlyIdSet = options.onlyContractIds ? new Set(options.onlyContractIds) : null
  const report: AccrualRecomputeReport = {
    recomputedContractIds: [],
    affectedFacilityIds: [],
    failures: [],
  }
  if (facilityIds.length === 0) return report
  if (ids.length === 0 && includeIds.length === 0) return report

  if (options.refreshMetrics !== false && ids.length > 0) {
    try {
      const { refreshContractMetricsForVendor } = await import(
        "@/lib/contracts/refresh-metrics-for-vendor"
      )
      const refreshedContractIds = new Set<string>()
      for (const facilityId of facilityIds) {
        for (const vendorId of ids) {
          try {
            const refresh = await refreshContractMetricsForVendor({
              vendorId,
              facilityId,
              shortfallLedger: false,
              skipContractIds: refreshedContractIds,
            })
            for (const id of refresh.changedContractIds) onlyIdSet?.add(id)
            for (const f of refresh.failures) {
              report.failures.push({
                step: `${f.step} (vendor ${vendorId})`,
                reason: f.reason,
                contractId: f.contractId,
              })
            }
          } catch (err) {
            console.error("[recomputeAccrualsAfterCogChange] refresh-metrics failed", err, {
              facilityId,
              vendorId,
            })
            report.failures.push({
              step: `refresh-metrics (vendor ${vendorId})`,
              reason: RECOMPUTE_FAILURE_REASON,
            })
          }
        }
      }
    } catch (err) {
      console.error("[recomputeAccrualsAfterCogChange] refresh-metrics load failed", err, {
        facilityIds,
      })
      report.failures.push({ step: "refresh-metrics", reason: RECOMPUTE_FAILURE_REASON })
    }
  }

  const onlyIds = onlyIdSet ? [...onlyIdSet] : null
  let contracts: {
    id: string
    contractType: string
    facilityId: string | null
    contractFacilities: { facilityId: string }[]
  }[] = []
  try {
    const branches: Prisma.ContractWhereInput[] = []
    if (ids.length > 0 && (onlyIds === null || onlyIds.length > 0)) {
      branches.push({
        ...engineEligibleContractWhere(),
        AND: [
          facilityIds.length === 1
            ? contractsOwnedByFacility(facilityIds[0])
            : contractsOwnedByFacilities(facilityIds),
          { OR: [{ vendorId: { in: ids } }, { additionalVendorIds: { hasSome: ids } }] },
        ],
        ...(onlyIds ? { id: { in: onlyIds } } : {}),
      })
    }
    if (includeIds.length > 0) {
      branches.push({
        id: { in: includeIds },
        ...(facilityIds.length === 1
          ? contractsOwnedByFacility(facilityIds[0])
          : contractsOwnedByFacilities(facilityIds)),
      })
    }
    if (branches.length === 0) return report
    contracts = (
      await prisma.contract.findMany({
        where: branches.length === 1 ? branches[0] : { OR: branches },
        select: {
          id: true,
          contractType: true,
          facilityId: true,
          contractFacilities: { select: { facilityId: true } },
        },
      })
    ).filter((c) => !excludeIds.has(c.id))
  } catch (err) {
    console.error("[recomputeAccrualsAfterCogChange] contract lookup failed", err, {
      facilityIds,
    })
    report.failures.push({ step: "accrual-recompute (contract lookup)", reason: RECOMPUTE_FAILURE_REASON })
  }
  if (contracts.length === 0) return report
  report.affectedFacilityIds = [
    ...new Set(contracts.flatMap((c) => contractParticipatingFacilityIds(c))),
  ]

  const callerFacilityOf = (c: (typeof contracts)[number]): string =>
    c.facilityId && facilityIds.includes(c.facilityId)
      ? c.facilityId
      : (c.contractFacilities?.find((cf) => facilityIds.includes(cf.facilityId))?.facilityId ??
        facilityIds[0])

  const { recomputeAccrualForContractWithFacility } = await import(
    "@/lib/contracts/recompute/accrual-engine"
  )
  for (const contract of contracts) {
    const facilityId = callerFacilityOf(contract)
    try {
      await recomputeAccrualForContractWithFacility(contract.id, facilityId)
      report.recomputedContractIds.push(contract.id)
    } catch (err) {
      console.error("[recomputeAccrualsAfterCogChange] accrual recompute failed", err, {
        facilityId,
        contractId: contract.id,
      })
      report.failures.push({
        step: "accrual-recompute",
        reason: RECOMPUTE_FAILURE_REASON,
        contractId: contract.id,
      })
    }
  }

  const byFacility = new Map<string, { id: string; contractType: string }[]>()
  for (const contract of contracts) {
    const facilityId = callerFacilityOf(contract)
    const list = byFacility.get(facilityId) ?? []
    list.push({ id: contract.id, contractType: contract.contractType })
    byFacility.set(facilityId, list)
  }
  try {
    const { recomputeShortfallLedgersForContracts } = await import(
      "@/lib/contracts/refresh-metrics-for-vendor"
    )
    for (const [facilityId, list] of byFacility) {
      for (const f of await recomputeShortfallLedgersForContracts(list, facilityId)) {
        report.failures.push(f)
      }
    }
  } catch (err) {
    console.error("[recomputeAccrualsAfterCogChange] shortfall ledger failed", err, {
      facilityIds,
    })
    report.failures.push({ step: "shortfall-ledger", reason: RECOMPUTE_FAILURE_REASON })
  }
  try {
    const { invalidateFacilitiesAnalytics } = await import("@/lib/actions/analytics/_cache")
    await invalidateFacilitiesAnalytics(report.affectedFacilityIds)
  } catch (err) {
    console.error("[recomputeAccrualsAfterCogChange] analytics invalidation failed", err, {
      facilityIds: report.affectedFacilityIds,
    })
  }
  return report
}

export function accrualRecomputeWarnings(
  report: AccrualRecomputeReport,
): { step: string; reason: string }[] {
  return report.failures.map((f) => ({
    step: f.contractId ? `${f.step} (${f.contractId})` : f.step,
    reason: f.reason,
  }))
}
