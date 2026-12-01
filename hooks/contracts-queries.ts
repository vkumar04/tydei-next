import { keepPreviousData, queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getContracts } from "@/lib/actions/contracts/list"
import { getContractStats } from "@/lib/actions/contracts/stats"
import { getFacilityPendingContracts } from "@/lib/actions/pending-contracts"
import type { ContractFilters } from "@/lib/validators/contracts"
import type { FacilityScope } from "@/lib/actions/contracts-auth"

export const CONTRACTS_LIST_PAGE_SIZE = 100

export function parseFacilityScope(param: string | null | undefined): FacilityScope {
  return param === "all" || param === "shared" ? param : "this"
}

export const contractQueries = {
  list: (facilityId: string, filters?: Partial<ContractFilters>) =>
    queryOptions({
      queryKey: queryKeys.contracts.list(facilityId, filters),
      queryFn: () => getContracts({ ...filters, facilityId }),
      placeholderData: keepPreviousData,
    }),
  stats: (facilityId: string, scope: FacilityScope = "this") =>
    queryOptions({
      queryKey: queryKeys.contracts.stats(facilityId, scope),
      queryFn: () => getContractStats({ facilityScope: scope }),
    }),
  facilityPending: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.pendingContracts.facility(facilityId),
      queryFn: () => getFacilityPendingContracts(facilityId),
    }),
}
