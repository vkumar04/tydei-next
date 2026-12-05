"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import { toast } from "sonner"
import {
  createCOGRecord,
  deleteCOGRecord,
  bulkDeleteCOGRecords,
  clearAllCOGRecords,
  getCOGImportHistory,
  deleteCOGFileByDate,
  updateCOGRecord,
} from "@/lib/actions/cog-records"
import type { bulkImportCOGRecords } from "@/lib/actions/cog-import"
import { postImportJson } from "@/lib/api/post-import"
import { backfillCOGEnrichment } from "@/lib/actions/cog-import/backfill"
import { rematchSummaryMessage } from "@/lib/cog/rematch-summary"
import type { BulkImportInput, COGFilters } from "@/lib/validators/cog-records"
import { cogQueries } from "@/hooks/cog-queries"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"

export const COG_INVALIDATE = [
  queryKeys.cogRecords.all,
  queryKeys.contracts.categoryMarketShareBase,
  queryKeys.dashboard.all,
  queryKeys.rebateOptimizer.opportunitiesBase,
  queryKeys.rebateOptimizer.cogDerivedBase,
]

export function useCOGRecords(
  facilityId: string,
  filters?: Partial<COGFilters>
) {
  return useQuery(cogQueries.records(facilityId, filters))
}

export function useCOGImportHistory(facilityId: string) {
  return useQuery({
    queryKey: queryKeys.cogRecords.importHistory(facilityId),
    queryFn: () => getCOGImportHistory(facilityId),
  })
}

export function useCOGStats(facilityId: string) {
  return useQuery(cogQueries.stats(facilityId))
}

export function useCreateCOGRecord() {
  return useToastMutation(createCOGRecord, {
    invalidate: COG_INVALIDATE,
    onSuccess: (r) => warnRecomputeFailures("COG record create", r),
    success: "COG record created",
    error: "Failed to create record",
  })
}

export function useImportCOGRecords() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: BulkImportInput) =>
      postImportJson<Awaited<ReturnType<typeof bulkImportCOGRecords>>>("/api/import-cog", input),
    onSuccess: (result) => {
      for (const key of COG_INVALIDATE) qc.invalidateQueries({ queryKey: key })
      toast.success(
        `Imported ${result.imported} records (${result.skipped} skipped, ${result.errors} errors)`
      )
      warnRecomputeFailures("COG import", result)
    },
    onError: (err) => toast.error(clientErrorMessage(err, "Import failed")),
  })
}

export function useDeleteCOGRecord() {
  return useToastMutation(deleteCOGRecord, {
    invalidate: COG_INVALIDATE,
    onSuccess: (r) => warnRecomputeFailures("COG record delete", r),
    success: "Record deleted",
    error: "Failed to delete record",
  })
}

export function useBulkDeleteCOGRecords() {
  return useToastMutation(bulkDeleteCOGRecords, {
    invalidate: COG_INVALIDATE,
    onSuccess: (r) => warnRecomputeFailures("COG bulk delete", r),
    success: (result) => `Deleted ${result.deleted} records`,
    error: "Failed to delete records",
  })
}

export function useClearAllCOGRecords() {
  return useToastMutation(clearAllCOGRecords, {
    invalidate: COG_INVALIDATE,
    onSuccess: (r) => warnRecomputeFailures("COG clear all", r),
    success: (result) =>
      `Cleared all ${result.deleted.toLocaleString()} COG records`,
    error: "Failed to clear records",
  })
}

export function useDeleteCOGFile() {
  return useToastMutation(deleteCOGFileByDate, {
    invalidate: COG_INVALIDATE,
    onSuccess: (r) => warnRecomputeFailures("COG file delete", r),
    success: (result) => `Deleted ${result.deleted} records`,
    error: "Failed to delete file",
  })
}

export function useUpdateCOGRecord() {
  return useToastMutation(
    ({ id, data }: { id: string; data: Parameters<typeof updateCOGRecord>[1] }) =>
      updateCOGRecord(id, data),
    {
      invalidate: COG_INVALIDATE,
      onSuccess: (r) => warnRecomputeFailures("COG record update", r),
      success: "Record updated",
      error: "Failed to update record",
    },
  )
}

export function useBackfillCOGEnrichment() {
  return useToastMutation(backfillCOGEnrichment, {
    invalidate: COG_INVALIDATE,
    onSuccess: (r) => warnRecomputeFailures("COG enrichment backfill", r),
    success: (r) => rematchSummaryMessage(r),
    error: "Backfill failed",
  })
}
