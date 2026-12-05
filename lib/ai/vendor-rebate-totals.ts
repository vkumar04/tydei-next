import { prisma } from "@/lib/db"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import {
  CAPITAL_SPLIT_CONTRACT_SELECT,
  loadTieInCapitalTargets,
} from "@/lib/contracts/rebate-capital-filter"
import { VENDOR_CAPITAL_SPLIT_NOTE } from "@/lib/vendor/contract-header-labels"
import {
  buildAiRebateTotalsCore,
  type AiRebateTotals,
  type AiRebateTotalsContract,
  type AiRebateTotalsWindowKey,
} from "@/lib/ai/rebate-totals-core"

export interface VendorAiRebateTotalsContract extends AiRebateTotalsContract {
  facility: string | null
}

export interface VendorAiRebateTotals extends AiRebateTotals<VendorAiRebateTotalsContract> {
  capitalSplitNote: string
}

const BASIS =
  "Earned rebates come from the rebate ledger on contracts where your vendor is the primary vendor, in the divisions you can see: rows whose pay period ended in the window. Collected on earned is what was collected against those earned rows (not cash received in the window), outstanding is earned minus collected on those rows, and cash received is every collection dated in the window. Rebates on contracts you are only a grouped secondary vendor on are not included. In the contracts list, earnedYTD and earnedLifetime are per window, and outstandingLifetime is always lifetime, whatever window was asked for. Open-period projections are not included."

export async function loadVendorAiRebateTotals(
  vendorId: string,
  divisionIds: string[] | undefined,
  asOf: Date = new Date(),
  window: AiRebateTotalsWindowKey | null = null,
): Promise<VendorAiRebateTotals> {
  const primary = contractsPrimaryOwnedByVendor(vendorId, divisionIds)
  const rows = await prisma.rebate
    .findMany({
      where: { contract: primary },
      select: {
        id: true,
        contractId: true,
        payPeriodEnd: true,
        rebateEarned: true,
        collectionDate: true,
        rebateCollected: true,
        contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
      },
    })
    .then((list) => loadTieInCapitalTargets(prisma, list, primary))
  const core = buildAiRebateTotalsCore(rows, asOf, window)
  const names =
    core.top.length === 0
      ? []
      : await prisma.contract.findMany({
          where: { AND: [primary, { id: { in: core.top.map((c) => c.contractId) } }] },
          select: { id: true, name: true, facility: { select: { name: true } } },
        })
  const nameById = new Map(names.map((c) => [c.id, c]))

  return {
    basis: BASIS,
    capitalSplitNote: VENDOR_CAPITAL_SPLIT_NOTE,
    window: core.window,
    ...core.windows,
    contracts: core.top.flatMap((c) => {
      const named = nameById.get(c.contractId)
      if (!named) return []
      return [{ ...c, contractName: named.name, facility: named.facility?.name ?? null }]
    }),
    contractCount: core.ranked.length,
  }
}
