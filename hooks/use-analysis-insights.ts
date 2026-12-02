"use client"

import { useMutation, useQuery } from "@tanstack/react-query"
import { generateFacilityAnalysisInsights } from "@/lib/actions/ai/facility-analysis-insights"
import type { AnalysisDataScope } from "@/lib/actions/facility-analysis-data"
import { generateVendorOpportunityInsights } from "@/lib/actions/ai/vendor-opportunity-insights"
import { vendorProspectiveQueries } from "@/hooks/vendor-prospective-queries"
import type {
  FacilityAnalysisInsights,
  FacilityInsightSnapshot,
  VendorInsightSnapshot,
  VendorOpportunityInsights,
} from "@/lib/ai/analysis-insight-schemas"

export function useFacilityAnalysisInsights() {
  return useMutation<
    FacilityAnalysisInsights,
    Error,
    { snapshot: FacilityInsightSnapshot; scope?: AnalysisDataScope }
  >({
    mutationFn: ({ snapshot, scope }) =>
      generateFacilityAnalysisInsights(snapshot, scope),
    retry: false,
  })
}

export function useVendorOpportunityInsights() {
  return useMutation<VendorOpportunityInsights, Error, VendorInsightSnapshot>({
    mutationFn: (snapshot) => generateVendorOpportunityInsights(snapshot),
    retry: false,
  })
}

export function useVendorOpportunityData(vendorId: string, facilityId?: string) {
  return useQuery(vendorProspectiveQueries.opportunityData(vendorId, facilityId))
}
