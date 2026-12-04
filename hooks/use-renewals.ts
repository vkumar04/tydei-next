"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  getContractPerformanceHistory,
  getNextExpiringContract,
  getRenewalSummary,
} from "@/lib/actions/renewals"
import { renewalsQueries } from "@/hooks/vendor-renewals-queries"
import { submitRenewalProposal } from "@/lib/actions/renewals/proposals"

export function useExpiringContracts(
  entityId: string,
  windowDays: number,
  type: "facility" | "vendor"
) {
  return useQuery(renewalsQueries.expiring(entityId, windowDays, type))
}

export function useNextExpiringContract(
  facilityId: string,
  windowDays: number,
  enabled: boolean,
) {
  return useQuery({
    queryKey: queryKeys.renewals.nextExpiring(facilityId, windowDays),
    queryFn: () => getNextExpiringContract({ windowDays }),
    enabled,
  })
}

export function useRenewalSummary(contractId: string) {
  return useQuery({
    queryKey: queryKeys.renewals.summary(contractId),
    queryFn: () => getRenewalSummary(contractId),
    enabled: !!contractId,
  })
}

export function useContractPerformanceHistory(contractId: string | null) {
  return useQuery({
    queryKey: queryKeys.renewals.performanceHistory(contractId ?? ""),
    queryFn: () => getContractPerformanceHistory(contractId ?? ""),
    enabled: !!contractId,
  })
}

export function useSubmitRenewalProposal() {
  return useToastMutation(
    (input: {
      contractId: string
      notes: string
      proposedTerms?: {
        effectiveDate: string | null
        expirationDate: string | null
        priceChangePercent: number | null
        rebateRateChangePercent: number | null
        narrative: string | null
      }
    }) =>
      submitRenewalProposal({
        contractId: input.contractId,
        notes: input.notes,
        proposedTerms: input.proposedTerms ?? {
          effectiveDate: null,
          expirationDate: null,
          priceChangePercent: null,
          rebateRateChangePercent: null,
          narrative: null,
        },
      }),
    { invalidate: [queryKeys.renewals.all, queryKeys.contracts.all] },
  )
}
