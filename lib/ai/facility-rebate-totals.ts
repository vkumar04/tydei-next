import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { loadFacilityDashboardRebateRows } from "@/lib/dashboard/kpi-summary"
import {
  buildAiRebateTotalsCore,
  type AiRebateTotals,
  type AiRebateTotalsContract,
  type AiRebateTotalsWindowKey,
} from "@/lib/ai/rebate-totals-core"

export {
  AI_REBATE_TOTALS_CONTRACT_LIMIT,
  type AiRebateTotalsWindow,
} from "@/lib/ai/rebate-totals-core"

export interface FacilityAiRebateTotalsContract extends AiRebateTotalsContract {
  vendor: string
}

export type FacilityAiRebateTotals = AiRebateTotals<FacilityAiRebateTotalsContract>

const BASIS =
  "Earned rebates come from the rebate ledger: rows whose pay period ended in the window. Collected on earned is what was collected against those earned rows (not cash received in the window), outstanding is earned minus collected on those rows, and cash received is every collection dated in the window. Capital paydown is the part applied to equipment balances on tie-in and capital contracts. These are the dashboard's figures: only rebates recorded for this facility, on contracts it owns or participates in. On a contract shared with other facilities, getContractPerformance covers the whole contract and can show more. In the contracts list, earnedYTD and earnedLifetime are per window, and outstandingLifetime is always lifetime, whatever window was asked for. Open-period projections are not included."

export async function loadFacilityAiRebateTotals(
  facilityId: string,
  asOf: Date = new Date(),
  window: AiRebateTotalsWindowKey | null = null,
): Promise<FacilityAiRebateTotals> {
  const rows = await loadFacilityDashboardRebateRows(facilityId)
  const core = buildAiRebateTotalsCore(rows, asOf, window)
  const names =
    core.top.length === 0
      ? []
      : await prisma.contract.findMany({
          where: {
            AND: [contractsOwnedByFacility(facilityId), { id: { in: core.top.map((c) => c.contractId) } }],
          },
          select: { id: true, name: true, vendor: { select: { name: true } } },
        })
  const nameById = new Map(names.map((c) => [c.id, c]))

  return {
    basis: BASIS,
    window: core.window,
    ...core.windows,
    contracts: core.top.flatMap((c) => {
      const named = nameById.get(c.contractId)
      if (!named) return []
      return [{ ...c, contractName: named.name, vendor: named.vendor.name }]
    }),
    contractCount: core.ranked.length,
  }
}
