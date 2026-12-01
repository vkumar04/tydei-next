import { queryOptions } from "@tanstack/react-query"
import type { PeriodRange } from "@/lib/dates/period-range"
import {
  getVendorPerformance,
  getVendorPerformanceCategoryBreakdown,
  getVendorPerformanceContracts,
  getVendorPerformanceMonthlyTrend,
  getVendorPerformanceTiers,
} from "@/lib/actions/vendor-analytics"
import { getVendorCustomerConcentration } from "@/lib/actions/analytics/vendor-customer-concentration"
import { getVendorCrossVendorTieInMemberships } from "@/lib/actions/analytics/cross-vendor-tie-in"
import { queryKeys } from "@/lib/query-keys"

export const DEFAULT_PERFORMANCE_RANGE: PeriodRange = "ytd"
export const CUSTOMER_CONCENTRATION_TRAILING_DAYS = 365

export const vendorPerformanceQueries = {
  performance: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorAnalytics.performance(vendorId),
      queryFn: () => getVendorPerformance(vendorId),
    }),
  contracts: (vendorId: string, range: PeriodRange) =>
    queryOptions({
      queryKey: queryKeys.vendorAnalytics.performanceContracts(vendorId, range),
      queryFn: () => getVendorPerformanceContracts(vendorId, range),
    }),
  monthlyTrend: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorAnalytics.performanceMonthlyTrend(vendorId),
      queryFn: () => getVendorPerformanceMonthlyTrend(vendorId),
    }),
  categories: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorAnalytics.performanceCategories(vendorId),
      queryFn: () => getVendorPerformanceCategoryBreakdown(vendorId),
    }),
  tiers: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.vendorAnalytics.performanceTiers(vendorId),
      queryFn: () => getVendorPerformanceTiers(vendorId),
    }),
  customerConcentration: () =>
    queryOptions({
      queryKey: queryKeys.vendorAnalytics.customerConcentration(
        CUSTOMER_CONCENTRATION_TRAILING_DAYS,
      ),
      queryFn: () =>
        getVendorCustomerConcentration({
          trailingDays: CUSTOMER_CONCENTRATION_TRAILING_DAYS,
        }),
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
    }),
  tieInMemberships: () =>
    queryOptions({
      queryKey: queryKeys.vendorAnalytics.tieInMemberships(),
      queryFn: () => getVendorCrossVendorTieInMemberships(),
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
    }),
}
