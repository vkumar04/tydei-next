"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  setSpendTarget,
  getSpendTargets,
} from "@/lib/actions/rebate-optimizer"
import { rebateOptimizerQueries } from "@/hooks/rebate-optimizer-queries"

export function useRebateOpportunities(facilityId: string) {
  return useQuery(rebateOptimizerQueries.opportunities(facilityId))
}

export function useRebateOptimizerEngine(facilityId: string) {
  return useQuery(rebateOptimizerQueries.engine(facilityId))
}

export function useSpendTargets(facilityId: string) {
  return useQuery({
    queryKey: queryKeys.rebateOptimizer.spendTargets(facilityId),
    queryFn: () => getSpendTargets(facilityId),
  })
}

export function useSetSpendTarget() {
  return useToastMutation(
    (input: {
      contractId: string
      facilityId: string
      targetSpend: number
      targetDate: string
    }) => setSpendTarget(input),
    { invalidate: [queryKeys.rebateOptimizer.all] },
  )
}
