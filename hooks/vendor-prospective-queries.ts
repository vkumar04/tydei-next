import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getVendorProposals, getVendorBenchmarks } from "@/lib/actions/prospective"
import { listDividendProposals } from "@/lib/actions/dividend-proposals"
import { listPayorVolumeDatasets } from "@/lib/actions/payor-volume"
import { listProformaStatements } from "@/lib/actions/proforma-statements"
import { listMedicareRateSets } from "@/lib/actions/medicare-rate-sets"
import { listMedicareRateOverrides } from "@/lib/actions/medicare-rate-overrides"
import { getVendorDivisionsWithMembers } from "@/lib/actions/division-members"
import { getVendorOpportunityData } from "@/lib/actions/vendor-opportunity-data"

export const vendorProspectiveQueries = {
  proposals: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.prospective.vendorProposals(vendorId),
      queryFn: () => getVendorProposals(vendorId),
    }),
  benchmarks: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.prospective.vendorBenchmarks(vendorId),
      queryFn: () => getVendorBenchmarks(),
      enabled: !!vendorId,
    }),
  dividendProposals: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.prospective.dividendProposals(vendorId),
      queryFn: () => listDividendProposals(),
    }),
  payorVolumeDatasets: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.prospective.payorVolumeDatasets(vendorId),
      queryFn: () => listPayorVolumeDatasets(),
    }),
  proformaStatements: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.prospective.proformaStatements(vendorId),
      queryFn: () => listProformaStatements(),
    }),
  medicareRateSets: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.prospective.medicareRateSets(vendorId),
      queryFn: () => listMedicareRateSets(),
    }),
  medicareRateOverrides: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.prospective.medicareRateOverrides(vendorId),
      queryFn: () => listMedicareRateOverrides(),
    }),
  divisionsWithMembers: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.divisionMembers.byVendor(vendorId),
      queryFn: () => getVendorDivisionsWithMembers(),
    }),
  opportunityData: (vendorId: string, facilityId?: string) =>
    queryOptions({
      queryKey: queryKeys.prospectiveAnalysis.vendorOpportunityData(
        vendorId,
        facilityId,
      ),
      queryFn: () => getVendorOpportunityData(facilityId),
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
    }),
}
