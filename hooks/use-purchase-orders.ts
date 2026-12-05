"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  getPurchaseOrder,
  createPurchaseOrder,
  updateDraftPurchaseOrder,
  updatePOStatus,
  searchProducts,
} from "@/lib/actions/purchase-orders"
import type {
  POFilters,
  UpdateDraftPOInput,
} from "@/lib/validators/purchase-orders"
import { purchaseOrderQueries } from "@/hooks/purchase-orders-queries"
import type { POStatus } from "@/lib/generated/prisma/client"
import { toast } from "sonner"

export function usePurchaseOrders(facilityId: string, filters?: Partial<POFilters>) {
  return useQuery(purchaseOrderQueries.list(facilityId, filters))
}

export function usePurchaseOrder(id: string) {
  return useQuery({
    queryKey: queryKeys.purchaseOrders.detail(id),
    queryFn: () => getPurchaseOrder(id),
    enabled: !!id,
  })
}

export function useCreatePurchaseOrder() {
  return useToastMutation(createPurchaseOrder, {
    invalidate: [queryKeys.purchaseOrders.all],
    error: "Failed to create PO",
  })
}

export function useUpdateDraftPurchaseOrder() {
  return useToastMutation(
    ({ id, input }: { id: string; input: UpdateDraftPOInput }) =>
      updateDraftPurchaseOrder(id, input),
    {
      invalidate: [queryKeys.purchaseOrders.all],
      error: "Failed to update draft PO",
    },
  )
}

export function useUpdatePOStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: POStatus }) =>
      updatePOStatus(id, status),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.detail(variables.id) })
      toast.success("PO status updated")
    },
    onError: (e) => toast.error(clientErrorMessage(e, "Failed to update status")),
  })
}

export function useProductSearch(
  facilityId: string,
  query: string,
  vendorId: string,
  orderDate: string,
) {
  const trimmed = query.trim()
  return useQuery({
    queryKey: queryKeys.purchaseOrders.productSearch(
      facilityId,
      vendorId,
      orderDate,
      trimmed,
    ),
    queryFn: () =>
      searchProducts({ facilityId, query: trimmed, vendorId, orderDate }),
    enabled: trimmed.length >= 2 && vendorId.length > 0,
  })
}

export function usePOStats(facilityId: string) {
  return useQuery(purchaseOrderQueries.stats(facilityId))
}

export function useFacilityVendors(facilityId: string) {
  return useQuery(purchaseOrderQueries.facilityVendors(facilityId))
}
