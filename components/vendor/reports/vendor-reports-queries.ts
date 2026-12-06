import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getVendorReportContracts } from "@/lib/actions/vendor-reports/contracts-list"
import { getVendorReportsOverview } from "@/lib/actions/vendor-reports/overview"
import { getVendorPurchaseLeakage } from "@/lib/actions/analytics/vendor-purchase-leakage"
import type { ReportsDateRange } from "./hub/vendor-reports-types"

export const PURCHASE_LEAKAGE_ROW_LIMIT = 250

export function vendorReportsRangeMonthsBack(months: number): ReportsDateRange {
  const to = new Date()
  const from = new Date(to)
  from.setUTCMonth(from.getUTCMonth() - months)
  return {
    from: from.toISOString().split("T")[0],
    to: to.toISOString().split("T")[0],
  }
}

export function defaultVendorReportsRange(): ReportsDateRange {
  return vendorReportsRangeMonthsBack(3)
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

export function ninetyDaysAgoIso(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 90)
  return d.toISOString().slice(0, 10)
}

export const vendorReportsQueries = {
  contracts: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorReports.contracts(vendorId),
      queryFn: () => getVendorReportContracts(),
    }),
  overview: (
    vendorId: string,
    facilityId: string,
    dateRange: ReportsDateRange,
    contractId: string = "all",
  ) =>
    queryOptions({
      queryKey: queryKeys.vendorReports.overview(vendorId, facilityId, dateRange, contractId),
      queryFn: () =>
        getVendorReportsOverview({
          dateFrom: new Date(dateRange.from),
          dateTo: new Date(dateRange.to),
          facilityId: facilityId === "all" ? undefined : facilityId,
          contractId: contractId === "all" ? undefined : contractId,
        }),
    }),
  purchaseLeakage: (vendorId: string, range: { from: string; to: string }) =>
    queryOptions({
      queryKey: queryKeys.vendorReports.purchaseLeakage(vendorId, range),
      queryFn: () =>
        getVendorPurchaseLeakage({
          fromDate: range.from,
          toDate: range.to,
          rowLimit: PURCHASE_LEAKAGE_ROW_LIMIT,
        }),
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
    }),
}
