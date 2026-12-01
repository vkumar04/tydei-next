"use client"

import { useQuery } from "@tanstack/react-query"
import type { DateRange } from "@/lib/query-keys"
import { vendorDashboardQueries } from "@/hooks/vendor-dashboard-queries"

export function useVendorDashboardStats(vendorId: string) {
  return useQuery(vendorDashboardQueries.stats(vendorId))
}

export function useVendorSpendTrend(vendorId: string, dateRange: DateRange) {
  return useQuery(vendorDashboardQueries.spendTrend(vendorId, dateRange))
}

export function useVendorMarketShareByCategory(vendorId: string) {
  return useQuery(vendorDashboardQueries.marketShareByCategory(vendorId))
}

export function useVendorContractStatus(vendorId: string) {
  return useQuery(vendorDashboardQueries.contractStatus(vendorId))
}

export function useVendorRecentContracts(vendorId: string) {
  return useQuery(vendorDashboardQueries.recentContracts(vendorId))
}
