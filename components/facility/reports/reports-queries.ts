import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getContracts } from "@/lib/actions/reports"
import { getVendors } from "@/lib/actions/vendors"
import { listReportSchedules } from "@/lib/actions/reports/schedule"

export const reportsHubQueries = {
  contracts: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.contracts.list(facilityId, { hub: true }),
      queryFn: () => getContracts(facilityId),
    }),
  vendors: () =>
    queryOptions({
      queryKey: queryKeys.vendors.list({ hub: true }),
      queryFn: () => getVendors(),
    }),
  schedules: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.reportSchedules.list(facilityId),
      queryFn: () => listReportSchedules(),
    }),
}
