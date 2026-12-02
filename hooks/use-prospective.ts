"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  createProposal,
  updateProposal,
  deleteProposal,
  getVendorProposalDetail,
} from "@/lib/actions/prospective"
import { vendorProspectiveQueries } from "@/hooks/vendor-prospective-queries"
import {
  importVendorBenchmarks,
  type VendorBenchmarkImportInput,
} from "@/lib/actions/benchmarks"
import { importInChunks } from "@/components/shared/uploads/chunked-import"

const BENCHMARK_CHUNK_SIZE = 2000

export function useCreateProposal() {
  return useToastMutation(createProposal, {
    invalidate: [queryKeys.prospective.all],
    success: "Proposal draft created",
    error: "Failed to create proposal",
  })
}

export function useUpdateProposal() {
  return useToastMutation(updateProposal, {
    invalidate: [queryKeys.prospective.all],
    success: "Proposal updated",
    error: "Failed to update proposal",
  })
}

export function useVendorProposals(vendorId: string) {
  return useQuery(vendorProspectiveQueries.proposals(vendorId))
}

export function useVendorProposalDetail(id: string | null) {
  return useQuery({
    queryKey: queryKeys.prospective.vendorProposalDetail(id ?? "none"),
    queryFn: () => getVendorProposalDetail(id!),
    enabled: !!id,
  })
}

export function useVendorBenchmarks(vendorId: string) {
  return useQuery(vendorProspectiveQueries.benchmarks(vendorId))
}

export function useImportVendorBenchmarks(vendorId: string) {
  return useToastMutation(
    (input: {
      items: VendorBenchmarkImportInput[]
      onProgress?: (done: number, total: number) => void
    }) =>
      importInChunks({
        items: input.items,
        chunkSize: BENCHMARK_CHUNK_SIZE,
        importChunk: (chunk) => importVendorBenchmarks(chunk),
        onProgress: input.onProgress,
      }),
    {
      invalidate: [
        queryKeys.prospective.vendorBenchmarks(vendorId),
        queryKeys.prospectiveAnalysis.vendorOpportunityData(vendorId),
      ],
      success: (res) =>
        `Imported ${res.inserted} benchmark row${res.inserted === 1 ? "" : "s"}` +
        (res.replaced > 0
          ? ` (replaced ${res.replaced} prior upload row${res.replaced === 1 ? "" : "s"})`
          : ""),
    },
  )
}

export function useDeleteProposal() {
  return useToastMutation((id: string) => deleteProposal(id), {
    invalidate: [queryKeys.prospective.all],
    success: "Proposal deleted",
    error: "Failed to delete proposal",
  })
}
