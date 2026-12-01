import { queryOptions } from "@tanstack/react-query"
import { queryKeys, type DateRange } from "@/lib/query-keys"
import {
  getVendorDashboardStats,
  getVendorSpendTrend,
  getVendorMarketShareByCategory,
  getVendorContractStatusBreakdown,
  getVendorRecentContracts,
} from "@/lib/actions/vendor-dashboard"

export function defaultVendorDashboardRange(): DateRange {
  const now = new Date()
  const from = new Date(now.getFullYear(), 0, 1)
  const to = new Date(now.getFullYear(), 11, 31)
  return { from: from.toISOString().split("T")[0], to: to.toISOString().split("T")[0] }
}

export const vendorDashboardQueries = {
  stats: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorDashboard.stats(vendorId),
      queryFn: () => getVendorDashboardStats(vendorId),
    }),
  spendTrend: (vendorId: string, dateRange: DateRange) =>
    queryOptions({
      queryKey: queryKeys.vendorDashboard.spendTrend(vendorId, dateRange),
      queryFn: () =>
        getVendorSpendTrend({
          vendorId,
          dateFrom: dateRange.from,
          dateTo: dateRange.to,
        }),
    }),
  marketShareByCategory: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorDashboard.marketShareByCategory(vendorId),
      queryFn: () => getVendorMarketShareByCategory(vendorId),
    }),
  contractStatus: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorDashboard.contractStatus(vendorId),
      queryFn: () => getVendorContractStatusBreakdown(vendorId),
    }),
  recentContracts: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorDashboard.recentContracts(vendorId),
      queryFn: () => getVendorRecentContracts(vendorId),
    }),
}
