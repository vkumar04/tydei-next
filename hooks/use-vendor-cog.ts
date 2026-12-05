"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { queryKeys } from "@/lib/query-keys"
import {
  getVendorCogRecords,
  getVendorCogStats,
  recomputeVendorCogMatches,
  type VendorCogFilters,
} from "@/lib/actions/vendor-cog"
import type {
  BulkImportVendorCogOptions,
  VendorCogImportResult,
} from "@/lib/actions/imports/vendor-cog-import"
import { postImportJson } from "@/lib/api/post-import"

export function useVendorCogRecords(
  vendorId: string,
  filters: VendorCogFilters = {},
) {
  return useQuery({
    queryKey: queryKeys.vendorCog.list(vendorId, filters as Record<string, unknown>),
    queryFn: () => getVendorCogRecords(filters),
  })
}

export function useVendorCogStats(vendorId: string) {
  return useQuery({
    queryKey: queryKeys.vendorCog.stats(vendorId),
    queryFn: () => getVendorCogStats(),
  })
}

export function useImportVendorCog(vendorId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      rows: Record<string, string>[]
      opts?: BulkImportVendorCogOptions
    }) => postImportJson<VendorCogImportResult>("/api/import-vendor-cog", input),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: queryKeys.vendorCog.base })
      const { imported, skipped } = result
      toast.success(
        `Imported ${imported.toLocaleString()} COG row${imported === 1 ? "" : "s"}` +
          (skipped > 0 ? ` (${skipped.toLocaleString()} skipped)` : ""),
      )
    },
    onError: (err) =>
      toast.error(clientErrorMessage(err, "Failed to import COG records")),
    meta: { vendorId },
  })
}

export function useRecomputeVendorCog(vendorId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => recomputeVendorCogMatches(),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: queryKeys.vendorCog.base })
      toast.success(
        `Matched ${result.onContract.toLocaleString()} of ${result.total.toLocaleString()} COG rows to a contract`,
      )
    },
    onError: (err) =>
      toast.error(clientErrorMessage(err, "Failed to recompute COG matches")),
    meta: { vendorId },
  })
}
