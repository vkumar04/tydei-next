"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  getPricingFiles,
  deletePricingFile,
  deletePricingFilesByVendor,
  getUploadedPricingFiles,
} from "@/lib/actions/pricing-files"
import type { bulkImportPricingFiles } from "@/lib/actions/pricing-files"
import type { BulkImportPricingInput } from "@/lib/validators/pricing-files"
import { postImportJson } from "@/lib/api/post-import"

export function usePricingFiles(
  facilityId: string,
  vendorId?: string
) {
  return useQuery({
    queryKey: queryKeys.pricingFiles.list(facilityId, vendorId),
    queryFn: () =>
      getPricingFiles({
        facilityId,
        ...(vendorId && { vendorId }),
        pageSize: 5000,
      }),
  })
}

export function useImportPricingFiles() {
  return useToastMutation(
    (input: BulkImportPricingInput) =>
      postImportJson<Awaited<ReturnType<typeof bulkImportPricingFiles>>>(
        "/api/import-pricing-files",
        input,
      ),
    {
      invalidate: [queryKeys.pricingFiles.all],
      success: (result) =>
        `Imported ${result.imported} pricing entries (${result.errors} errors)`,
      error: "Import failed",
    },
  )
}

export function useDeletePricingFilesByVendor() {
  return useToastMutation(
    ({ vendorId, facilityId }: { vendorId: string; facilityId: string }) =>
      deletePricingFilesByVendor(vendorId, facilityId),
    {
      invalidate: [queryKeys.pricingFiles.all, queryKeys.cogRecords.all],
      success: (result) =>
        `Deleted ${result.deleted.toLocaleString()} pricing rows`,
      error: "Failed to delete",
    },
  )
}

export function useDeletePricingFile() {
  return useToastMutation((id: string) => deletePricingFile(id), {
    invalidate: [queryKeys.pricingFiles.all],
    success: "Pricing row deleted",
    error: "Failed to delete",
  })
}

export function useUploadedPricingFiles() {
  return useQuery({
    queryKey: [...queryKeys.pricingFiles.all, "uploaded"] as const,
    queryFn: () => getUploadedPricingFiles(),
  })
}
