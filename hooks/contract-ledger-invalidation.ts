import type { QueryClient, QueryKey } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"

export function contractLedgerQueryKeys(contractId: string): readonly QueryKey[] {
  return [
    queryKeys.contracts.periods(contractId),
    queryKeys.contracts.rebates(contractId),
    queryKeys.contracts.creditsPayments(contractId),
    queryKeys.contracts.detail(contractId),
    queryKeys.contracts.capitalScheduleBase,
    queryKeys.contracts.capitalProjection(contractId),
    queryKeys.contracts.tieInShortfallLedger(contractId),
    queryKeys.contracts.tieInBundle(contractId),
    queryKeys.contracts.accrualTimeline(contractId),
  ]
}

export async function invalidateContractLedgerQueries(
  queryClient: QueryClient,
  contractId: string,
): Promise<void> {
  await Promise.all(
    contractLedgerQueryKeys(contractId).map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  )
}
