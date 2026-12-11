import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getRebateOpportunities } from "@/lib/actions/rebate-optimizer"
import { getRebateOpportunities as getRebateOpportunitiesEngine } from "@/lib/actions/rebate-optimizer-engine"

export const rebateOptimizerQueries = {
  opportunities: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.rebateOptimizer.opportunities(facilityId),
      queryFn: () => getRebateOpportunities(facilityId),
    }),
  engine: (facilityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.rebateOptimizer.opportunities(facilityId), "engine"] as const,
      queryFn: () => getRebateOpportunitiesEngine(),
      staleTime: 30_000,
      enabled: Boolean(facilityId),
    }),
}
