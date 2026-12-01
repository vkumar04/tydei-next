import { prisma } from "@/lib/db"
import { refreshContractMetrics } from "@/lib/actions/contracts/refresh-metrics"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"

export interface ContractRefreshFailure {
  step: string
  reason: string
  contractId: string
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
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
      failures.push({ step: "shortfall-ledger", reason: reasonOf(err), contractId: c.id })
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
}): Promise<RefreshContractMetricsForVendorResult> {
  const contracts = await prisma.contract.findMany({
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

  let refreshed = 0
  const changedContractIds: string[] = []
  const failures: ContractRefreshFailure[] = []
  for (const c of contracts) {
    try {
      const r = await refreshContractMetrics(c.id)
      refreshed++
      if (r.changed) changedContractIds.push(c.id)
    } catch (err) {
      console.error("[refreshContractMetricsForVendor]", err, {
        facilityId: input.facilityId,
        contractId: c.id,
      })
      failures.push({ step: "refresh-metrics", reason: reasonOf(err), contractId: c.id })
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
