import { prisma } from "@/lib/db"
import { refreshContractMetrics } from "@/lib/actions/contracts/refresh-metrics"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

export async function recomputeShortfallLedgersForContracts(
  contracts: readonly { id: string; contractType: string }[],
  facilityId: string,
): Promise<void> {
  const targets = contracts.filter(
    (c) => c.contractType === "tie_in" || c.contractType === "capital",
  )
  if (targets.length === 0) return
  const { recomputeTieInShortfallLedgerWithFacility } = await import(
    "@/lib/contracts/recompute/tie-in-shortfall-engine"
  )
  for (const c of targets) {
    try {
      await recomputeTieInShortfallLedgerWithFacility(c.id, facilityId)
    } catch (err) {
      console.error("[shortfall-ledger]", err, { contractId: c.id, facilityId })
    }
  }
}

export async function refreshContractMetricsForVendor(input: {
  vendorId: string
  facilityId: string
  shortfallLedger?: boolean
}): Promise<{
  refreshed: number
  changed: number
  errored: number
}> {
  const contracts = await prisma.contract.findMany({
    where: {
      facilityId: input.facilityId,
      OR: [
        { vendorId: input.vendorId },
        { additionalVendorIds: { has: input.vendorId } },
      ],
      ...engineEligibleContractWhere(),
    },
    select: { id: true, contractType: true },
  })

  let refreshed = 0
  let changed = 0
  let errored = 0
  for (const c of contracts) {
    try {
      const r = await refreshContractMetrics(c.id)
      refreshed++
      if (r.changed) changed++
    } catch (err) {
      errored++
      console.warn(
        `[refreshContractMetricsForVendor] contract ${c.id} failed:`,
        err,
      )
    }
  }
  if (input.shortfallLedger !== false) {
    await recomputeShortfallLedgersForContracts(contracts, input.facilityId)
  }
  return { refreshed, changed, errored }
}
