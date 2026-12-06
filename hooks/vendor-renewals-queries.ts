import { keepPreviousData, queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getExpiringContracts } from "@/lib/actions/renewals"
import { getVendorContracts } from "@/lib/actions/vendor-contracts"
import { getVendorPendingContracts } from "@/lib/actions/pending-contracts"
import type { ContractStatus } from "@/lib/generated/prisma/client"

export const VENDOR_RENEWALS_WINDOW_DAYS = 365
export const VENDOR_RENEWALS_WINDOW_OPTIONS = [
  { days: 365, label: "Next 12 months" },
  { days: 730, label: "Next 2 years" },
  { days: 1095, label: "Next 3 years" },
] as const
export const VENDOR_RENEWALS_PORTFOLIO_FILTERS = { pageSize: 1 }

export type VendorContractsFilters = {
  status?: ContractStatus | "all"
  search?: string
  facilityId?: string
  pageSize?: number
}

export const renewalsQueries = {
  expiring: (
    entityId: string,
    windowDays: number,
    type: "facility" | "vendor",
  ) =>
    queryOptions({
      queryKey: queryKeys.renewals.expiring(entityId, windowDays),
      queryFn: () =>
        getExpiringContracts({
          ...(type === "facility"
            ? { facilityId: entityId }
            : { vendorId: entityId, includeRenewalStageOverrides: true }),
          windowDays,
        }),
    }),
  vendorContracts: (vendorId: string, filters?: VendorContractsFilters) =>
    queryOptions({
      queryKey: queryKeys.vendorContracts.list(vendorId, filters),
      queryFn: () => getVendorContracts({ vendorId, ...filters }),
      placeholderData: keepPreviousData,
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    }),
  vendorPendingContracts: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.pendingContracts.vendor(vendorId),
      queryFn: () => getVendorPendingContracts(vendorId),
    }),
}
