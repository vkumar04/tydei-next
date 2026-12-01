import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getCOGRecords, getCOGStats } from "@/lib/actions/cog-records"
import { getVendorConcentration } from "@/lib/actions/cog/concentration"
import { getCogSpendTrend } from "@/lib/actions/cog/spend-trend"
import { getPricingImportHistory } from "@/lib/actions/imports/pricing-history"
import { getVendors } from "@/lib/actions/vendors"
import type { COGFilters } from "@/lib/validators/cog-records"

export const COG_RECORDS_PAGE_SIZE = 50

export const cogQueries = {
  records: (facilityId: string, filters?: Partial<COGFilters>) =>
    queryOptions({
      queryKey: queryKeys.cogRecords.list(facilityId, filters),
      queryFn: () => getCOGRecords({ ...filters, facilityId }),
    }),
  stats: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.cogRecords.stats(facilityId),
      queryFn: () => getCOGStats(),
    }),
  vendorConcentration: (facilityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.cogRecords.all, "vendor-concentration", facilityId] as const,
      queryFn: () => getVendorConcentration(facilityId),
    }),
  spendTrend: (facilityId: string) =>
    queryOptions({
      queryKey: [...queryKeys.cogRecords.all, "spend-trend", facilityId] as const,
      queryFn: () => getCogSpendTrend(facilityId),
    }),
  pricingImportHistory: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.pricingFiles.importHistory(facilityId),
      queryFn: () => getPricingImportHistory(),
    }),
  allVendors: () =>
    queryOptions({
      queryKey: queryKeys.vendors.all,
      queryFn: () => getVendors(),
    }),
}
