import { prisma } from "@/lib/db"
import { refreshContractMetricsWithFacility } from "@/lib/contracts/refresh-contract-metrics"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { RECOMPUTE_FAILURE_REASON } from "@/lib/contracts/recompute/failure-reason"

export interface ContractRefreshFailure {
  step: string
  reason: string
  contractId: string
}


export async function recomputeShortfallLedgersForContracts(
  contracts: readonly { id: string; contractType: string }[],
  facilityId: string,
): Promise<ContractRefreshFailure[]> {
  const targets = contracts.filter(
    (c) => c.contractType === "tie_in" || c.contractType === "capital",
  )
  if (targets.length === 0) return []
  const { recomputeTieInShortfallLedgerWithFacility } = await import(
    "@/lib/contracts/recompute/tie-in-shortfall-engine"
  )
  const failures: ContractRefreshFailure[] = []
  for (const c of targets) {
    try {
      await recomputeTieInShortfallLedgerWithFacility(c.id, facilityId)
    } catch (err) {
      console.error("[shortfall-ledger]", err, { contractId: c.id, facilityId })
      failures.push({ step: "shortfall-ledger", reason: RECOMPUTE_FAILURE_REASON, contractId: c.id })
    }
  }
  return failures
}

export interface RefreshContractMetricsForVendorResult {
  refreshed: number
  changed: number
  errored: number
  changedContractIds: string[]
  failures: ContractRefreshFailure[]
}

export async function refreshContractMetricsForVendor(input: {
  vendorId: string
  facilityId: string
  shortfallLedger?: boolean
  skipContractIds?: Set<string>
}): Promise<RefreshContractMetricsForVendorResult> {
  const found = await prisma.contract.findMany({
    where: {
      ...engineEligibleContractWhere(),
      AND: [
        contractsOwnedByFacility(input.facilityId),
        {
          OR: [
            { vendorId: input.vendorId },
            { additionalVendorIds: { has: input.vendorId } },
          ],
        },
      ],
    },
    select: { id: true, contractType: true },
  })
  const contracts = input.skipContractIds
    ? found.filter((c) => !input.skipContractIds?.has(c.id))
    : found
  for (const c of contracts) input.skipContractIds?.add(c.id)

  let refreshed = 0
  const changedContractIds: string[] = []
  const failures: ContractRefreshFailure[] = []
  for (const c of contracts) {
    try {
      const r = await refreshContractMetricsWithFacility(c.id, input.facilityId)
      refreshed++
      if (r.changed) changedContractIds.push(c.id)
    } catch (err) {
      console.error("[refreshContractMetricsForVendor]", err, {
        facilityId: input.facilityId,
        contractId: c.id,
      })
      failures.push({ step: "refresh-metrics", reason: RECOMPUTE_FAILURE_REASON, contractId: c.id })
    }
  }
  const errored = failures.length
  if (input.shortfallLedger !== false) {
    failures.push(
      ...(await recomputeShortfallLedgersForContracts(contracts, input.facilityId)),
    )
  }
  return {
    refreshed,
    changed: changedContractIds.length,
    errored,
    changedContractIds,
    failures,
  }
}
