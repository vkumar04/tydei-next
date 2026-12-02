"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  clearRebateInsightFlag,
  flagRebateInsight,
  getRebateOptimizerInsights,
  listRebateInsightFlags,
  type RebateInsightFlagRow,
} from "@/lib/actions/rebate-optimizer-insights"
import type {
  RebateInsight,
  RebateInsightsResponse,
} from "@/lib/ai/rebate-optimizer-schemas"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import { queryKeys } from "@/lib/query-keys"

const insightsQueryKey = queryKeys.rebateOptimizer.insights
const flagsQueryKey = queryKeys.rebateOptimizer.insightFlags

export function useRebateInsights(
  facilityId: string,
  opts?: { enabled?: boolean },
) {
  return useQuery<RebateInsightsResponse>({
    queryKey: insightsQueryKey(facilityId),
    queryFn: () => getRebateOptimizerInsights(facilityId),
    enabled: Boolean(facilityId) && (opts?.enabled ?? false),
    staleTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  })
}

export function useRegenerateRebateInsights(facilityId: string) {
  const qc = useQueryClient()

  return useMutation<RebateInsightsResponse>({
    mutationFn: () =>
      getRebateOptimizerInsights(facilityId, { forceFresh: true }),
    onSuccess: (data) => {
      qc.setQueryData(insightsQueryKey(facilityId), data)
    },
  })
}

export function useRebateInsightFlags(facilityId: string) {
  return useQuery<RebateInsightFlagRow[]>({
    queryKey: flagsQueryKey(facilityId),
    queryFn: () => listRebateInsightFlags(facilityId),
    enabled: Boolean(facilityId),
  })
}

export function useFlagRebateInsight(facilityId: string) {
  return useToastMutation<
    { insightId: string; snapshot: RebateInsight },
    { id: string }
  >((input) => flagRebateInsight(input), {
    invalidate: [flagsQueryKey(facilityId)],
  })
}

export function useClearRebateInsightFlag(facilityId: string) {
  return useToastMutation<string, void>((id) => clearRebateInsightFlag(id), {
    invalidate: [flagsQueryKey(facilityId)],
  })
}
