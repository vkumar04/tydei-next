import { queryOptions } from "@tanstack/react-query"
import {
  countCasesForFacility,
  getCasesForFacility,
  type GetCasesForFacilityFilters,
} from "@/lib/actions/case-costing/cases-list"
import {
  getSurgeonScorecardsForFacility,
  getFacilityAveragesForFacility,
} from "@/lib/actions/case-costing/surgeons"
import { getFacilityCaseCompliance } from "@/lib/actions/case-costing/compliance"
import { getFacilityPayorMix } from "@/lib/actions/case-costing/payor-mix"
import { getPayorContractsForFacility } from "@/lib/actions/case-costing/payor-margin"
import { getCase } from "@/lib/actions/cases"
import { queryKeys } from "@/lib/query-keys"

export const caseCostingQueries = {
  caseDetail: (id: string) =>
    queryOptions({
      queryKey: queryKeys.cases.detail(id),
      queryFn: () => getCase(id),
    }),
  cases: (facilityId: string, filters: GetCasesForFacilityFilters) =>
    queryOptions({
      queryKey: queryKeys.cases.costingCases(facilityId, filters),
      queryFn: () => getCasesForFacility(filters),
    }),
  casesCount: (facilityId: string, filters: GetCasesForFacilityFilters) =>
    queryOptions({
      queryKey: [...queryKeys.cases.costingCases(facilityId, filters), "count"],
      queryFn: () => countCasesForFacility(filters),
    }),
  surgeonScorecards: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.cases.costingSurgeonScorecards(facilityId),
      queryFn: () => getSurgeonScorecardsForFacility(),
    }),
  facilityAverages: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.cases.costingFacilityAverages(facilityId),
      queryFn: () => getFacilityAveragesForFacility(),
    }),
  compliance: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.cases.costingCompliance(facilityId),
      queryFn: () => getFacilityCaseCompliance(),
    }),
  payorMix: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.cases.costingPayorMix(facilityId),
      queryFn: () => getFacilityPayorMix(),
    }),
  payorMarginOptions: () =>
    queryOptions({
      queryKey: queryKeys.cases.payorMarginOptions(),
      queryFn: () => getPayorContractsForFacility(),
    }),
}
