"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import {
  renewalsQueries,
  type VendorContractsFilters,
} from "@/hooks/vendor-renewals-queries"
import { getVendorContractDetail } from "@/lib/actions/vendor-contracts"

export function useVendorContracts(
  vendorId: string,
  filters?: VendorContractsFilters,
) {
  return useQuery(renewalsQueries.vendorContracts(vendorId, filters))
}

export function useVendorContractDetail(id: string, vendorId: string) {
  return useQuery({
    queryKey: queryKeys.vendorContracts.detail(id),
    queryFn: () => getVendorContractDetail(id, vendorId),
    enabled: !!id,
  })
}
