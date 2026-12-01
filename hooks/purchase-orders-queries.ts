import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import {
  getPurchaseOrders,
  getPOStats,
  getFacilityVendors,
} from "@/lib/actions/purchase-orders"
import type { POFilters } from "@/lib/validators/purchase-orders"

export const PO_LIST_PAGE_SIZE = 50

export const purchaseOrderQueries = {
  list: (facilityId: string, filters?: Partial<POFilters>) =>
    queryOptions({
      queryKey: queryKeys.purchaseOrders.list(facilityId, filters),
      queryFn: () => getPurchaseOrders({ facilityId, ...filters }),
    }),
  stats: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.purchaseOrders.stats(facilityId),
      queryFn: () => getPOStats(facilityId),
    }),
  facilityVendors: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.purchaseOrders.vendors(facilityId),
      queryFn: () => getFacilityVendors(facilityId),
    }),
}
