"use client"

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getContracts } from "@/lib/actions/contracts/list"
import { contractQueries } from "@/hooks/contracts-queries"
import { getContract } from "@/lib/actions/contracts/get-contract"
import { createContractSafe } from "@/lib/actions/contracts/create"
import { updateContractSafe } from "@/lib/actions/contracts/update"
import { deleteContract } from "@/lib/actions/contracts/delete"
import type { ContractFilters } from "@/lib/validators/contracts"
import type { FacilityScope } from "@/lib/actions/contracts-auth"
import { toast } from "sonner"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"
import { tieInLinksUnlinkedNotice } from "@/lib/contracts/tie-in-link-notice"

const TIE_IN_LINK_CLEARED_NOTICE =
  "The capital contract link was removed because it pointed at a capital contract of the previous vendor. Its rebates no longer pay down that capital contract."

export function useContracts(facilityId: string, filters?: Partial<ContractFilters>) {
  return useQuery({
    ...contractQueries.list(facilityId, filters),
    placeholderData: keepPreviousData,
  })
}

export type ContractListRow = Awaited<
  ReturnType<typeof getContracts>
>["contracts"][number]

export const CONTRACTS_EXPORT_ROW_CAP = 1000

const EXPORT_PAGE_SIZE = 100

export async function fetchContractsForExport(
  facilityId: string,
  filters?: Partial<ContractFilters>,
): Promise<{ rows: ContractListRow[]; total: number; capped: boolean }> {
  const rows: ContractListRow[] = []
  let total = 0

  for (let page = 1; rows.length < CONTRACTS_EXPORT_ROW_CAP; page++) {
    const result = await getContracts({
      ...filters,
      facilityId,
      page,
      pageSize: EXPORT_PAGE_SIZE,
    })
    total = result.total
    rows.push(...result.contracts)
    if (result.contracts.length < EXPORT_PAGE_SIZE) break
    if (rows.length >= total) break
  }

  const kept = rows.slice(0, CONTRACTS_EXPORT_ROW_CAP)
  return {
    rows: kept,
    total,
    capped: kept.length < total,
  }
}

export function summarizeContractsExport(input: {
  exportedCount: number
  fetchedCount: number
  total: number
  capped: boolean
  narrowed: boolean
  stamp: string
}): { filename: string; message: string; tone: "success" | "warning" | "info" } {
  const { exportedCount, fetchedCount, total, capped, narrowed, stamp } = input
  const noun = exportedCount === 1 ? "contract" : "contracts"

  if (exportedCount === 0) {
    return {
      tone: "info",
      filename: `contracts-${stamp}.csv`,
      message: narrowed
        ? `None of the ${total} contracts matching the current filters belong to the selected facility — nothing to export.`
        : "No contracts match the current filters — nothing to export.",
    }
  }

  if (capped) {
    const reason =
      fetchedCount >= CONTRACTS_EXPORT_ROW_CAP
        ? `the export caps at ${CONTRACTS_EXPORT_ROW_CAP} rows`
        : "the server returned fewer rows than it matched"
    return {
      tone: "warning",
      filename: `contracts-${stamp}-first-${fetchedCount}-of-${total}.csv`,
      message: narrowed
        ? `Exported ${exportedCount} ${noun} for the selected facility, taken from the ${fetchedCount} most recently updated of ${total} matching contracts — ${reason}, so older rows for this facility are not in the file.`
        : `Exported the ${exportedCount} most recently updated of ${total} matching contracts — ${reason}. Narrow the filters to export the rest.`,
    }
  }

  return {
    tone: "success",
    filename: `contracts-${stamp}.csv`,
    message: narrowed
      ? `Exported ${exportedCount} of the ${total} matching ${total === 1 ? "contract" : "contracts"} (narrowed to the selected facility).`
      : `Exported ${exportedCount} ${noun}.`,
  }
}

export function useContract(
  id: string,
  periodId?: string,
  options?: {
    initialData?: Awaited<ReturnType<typeof getContract>>
  },
) {
  return useQuery({
    queryKey: queryKeys.contracts.detail(id, periodId),
    queryFn: () => getContract(id, periodId ? { periodId } : undefined),
    enabled: !!id,
    initialData: periodId ? undefined : options?.initialData,
  })
}

export function useContractStats(
  facilityId: string,
  scope: FacilityScope = "this",
) {
  return useQuery(contractQueries.stats(facilityId, scope))
}

export function useCreateContract() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (
      input: Parameters<typeof createContractSafe>[0],
    ) => {
      const result = await createContractSafe(input)
      if (!result.ok) {
        const err = new Error(result.error)
        if (result.code) (err as { code?: string }).code = result.code
        throw err
      }
      return result.contract
    },
    onSuccess: (contract) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.contracts.all })
      toast.success("Contract created successfully")
      warnRecomputeFailures("Contract create", contract)
    },
    onError: (error) => {
      toast.error(humanizeServerActionError(error, "Failed to create contract"))
    },
  })
}

function humanizeServerActionError(
  error: unknown,
  fallback: string,
): string {
  const msg =
    error instanceof Error ? error.message : String(error ?? "")
  const digest =
    error instanceof Error && "digest" in error
      ? String((error as { digest?: unknown }).digest ?? "")
      : ""
  if (!msg) return digest ? `${fallback} (digest ${digest})` : fallback
  if (
    msg.startsWith("An error occurred in the Server Components render") ||
    msg.includes("specific message could not be") ||
    msg.includes("digest property")
  ) {
    return digest
      ? `${fallback}. Server-log digest: ${digest}. Share this hash with engineering to find the underlying error.`
      : `${fallback}. The server logged the specific reason — ask an engineer to grep the server logs for the digest hash.`
  }
  return msg
}

export function useUpdateContract() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string
      data: Parameters<typeof updateContractSafe>[1]
    }) => {
      const result = await updateContractSafe(id, data)
      if (!result.ok) throw new Error(result.error)
      return result.contract
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.contracts.all })
      queryClient.invalidateQueries({
        queryKey: queryKeys.contracts.detail(variables.id),
      })
      toast.success("Contract updated successfully")
      if (data.tieInCapitalLinkCleared) toast.warning(TIE_IN_LINK_CLEARED_NOTICE, { duration: 12_000 })
      const unlinkedNotice = tieInLinksUnlinkedNotice(data.tieInLinksUnlinked)
      if (unlinkedNotice) toast.warning(unlinkedNotice, { duration: 12_000 })
      warnRecomputeFailures("Contract update", data)
    },
    onError: (error) => {
      toast.error(humanizeServerActionError(error, "Failed to update contract"))
    },
  })
}

export function useDeleteContract() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteContract,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.contracts.all })
      toast.success("Contract deleted successfully")
      warnRecomputeFailures("Contract delete", result)
    },
    onError: (error) => {
      toast.error(humanizeServerActionError(error, "Failed to delete contract"))
    },
  })
}
