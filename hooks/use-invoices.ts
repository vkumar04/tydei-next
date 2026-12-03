"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  getInvoices,
  getInvoice,
  getInvoiceSummary,
  importInvoice,
  validateInvoice,
  approveInvoice,
  markInvoicePaid,
  flagInvoiceLineItem,
  resolveInvoiceLineItem,
  deleteInvoice,
  revalidateInvoice,
  revalidateAllInvoices,
  voidInvoice,
} from "@/lib/actions/invoices"
import type { FindingAcknowledgement } from "@/lib/invoices/findings"
import { getInvoicesForVendor } from "@/lib/actions/vendor-invoices"
import {
  flagInvoiceAsDisputed,
  resolveInvoiceDispute,
} from "@/lib/actions/invoices/dispute"
import type { ImportInvoiceInput, InvoiceFilters } from "@/lib/validators/invoices"
import type { SafeResult } from "@/lib/actions/safe-result"
import { importToastMessage, type InvoiceRevalidateAllResult } from "@/lib/invoices/action-types"

const MAX_REVALIDATE_ROUNDS = 500
import { toast } from "sonner"

export function unwrapInvoiceResult<T>(result: SafeResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

export function useInvoices(entityId: string, filters?: Partial<InvoiceFilters>) {
  return useQuery({
    queryKey: queryKeys.invoices.list(entityId, filters),
    queryFn: () => getInvoices({ ...filters }),
  })
}

export function useVendorInvoices(vendorId: string, filters?: Partial<InvoiceFilters>) {
  return useQuery({
    queryKey: queryKeys.invoices.list(`vendor:${vendorId}`, filters),
    queryFn: () => getInvoicesForVendor(filters),
    enabled: !!vendorId,
  })
}

export function useInvoiceSummary(facilityId: string) {
  return useQuery({
    queryKey: queryKeys.invoices.list(facilityId, { summary: true }),
    queryFn: () => getInvoiceSummary(facilityId),
    enabled: !!facilityId,
  })
}

export function useInvoice(id: string) {
  return useQuery({
    queryKey: queryKeys.invoices.detail(id),
    queryFn: () => getInvoice(id),
    enabled: !!id,
  })
}

export function useImportInvoice() {
  return useToastMutation(
    async (input: ImportInvoiceInput) => unwrapInvoiceResult(await importInvoice(input)),
    {
      invalidate: [queryKeys.invoices.all],
      error: "Failed to import invoice",
      onSuccess: (result) => {
        if (result.validationError) {
          toast.warning(`Invoice ${result.invoiceNumber} imported, but validation did not run`, {
            description: `${result.validationError} Open the invoice and choose Re-validate.`,
          })
        } else if (result.findingCount > 0) {
          toast.warning(importToastMessage(result))
        } else {
          toast.success(importToastMessage(result))
        }
      },
    },
  )
}

export function useValidateInvoice(id: string) {
  return useQuery({
    queryKey: queryKeys.invoices.validation(id),
    queryFn: () => validateInvoice(id),
    enabled: !!id,
  })
}

export interface InvoiceDecisionInput {
  invoiceId: string
  acknowledgement?: FindingAcknowledgement
}

export function useApproveInvoice() {
  return useToastMutation(
    async ({ invoiceId, acknowledgement }: InvoiceDecisionInput) =>
      unwrapInvoiceResult(await approveInvoice(invoiceId, acknowledgement)),
    {
      invalidate: [queryKeys.invoices.all],
      success: (result) => `Invoice ${result.invoiceNumber} approved`,
      error: "Failed to approve invoice",
    },
  )
}

export function useMarkInvoicePaid() {
  return useToastMutation(
    async ({ invoiceId, acknowledgement }: InvoiceDecisionInput) =>
      unwrapInvoiceResult(await markInvoicePaid(invoiceId, acknowledgement)),
    {
      invalidate: [queryKeys.invoices.all],
      success: (result) => `Invoice ${result.invoiceNumber} marked paid`,
      error: "Failed to mark invoice paid",
    },
  )
}

export function useVoidInvoice() {
  return useToastMutation(
    async (input: { invoiceId: string; reason: string }) =>
      unwrapInvoiceResult(await voidInvoice(input)),
    {
      invalidate: [queryKeys.invoices.all],
      success: (result) => `Invoice ${result.invoiceNumber} voided`,
      error: "Failed to void invoice",
    },
  )
}

export function useRevalidateInvoice() {
  return useToastMutation(
    async (invoiceId: string) => unwrapInvoiceResult(await revalidateInvoice(invoiceId)),
    {
      invalidate: [queryKeys.invoices.all],
      success: (result) =>
        result.findingCount === 0
          ? "Re-validated — no findings"
          : `Re-validated — ${result.findingCount} finding${result.findingCount === 1 ? "" : "s"}`,
      error: "Failed to re-validate invoice",
    },
  )
}

export function useRevalidateAllInvoices() {
  return useToastMutation(async () => {
    let cursor: string | null = null
    let invoicesProcessed = 0
    const failures: InvoiceRevalidateAllResult["failures"] = []
    for (let round = 0; round < MAX_REVALIDATE_ROUNDS; round++) {
      const result: InvoiceRevalidateAllResult = unwrapInvoiceResult(
        await revalidateAllInvoices({ cursor }),
      )
      invoicesProcessed += result.invoicesProcessed
      failures.push(...result.failures)
      cursor = result.nextCursor
      if (cursor === null) break
    }
    return { invoicesProcessed, failures, nextCursor: cursor }
  }, {
    invalidate: [queryKeys.invoices.all],
    error: "Failed to re-validate invoices",
    onSuccess: (result) => {
      if (result.failures.length > 0) {
        toast.warning(
          `Re-validated ${result.invoicesProcessed}, ${result.failures.length} failed`,
          {
            description: result.failures
              .slice(0, 3)
              .map((f) => `${f.invoiceNumber}: ${f.error}`)
              .join("; "),
          },
        )
      } else {
        toast.success(
          `Re-validated ${result.invoicesProcessed} invoice${result.invoicesProcessed === 1 ? "" : "s"}`,
        )
      }
    },
  })
}

export function useFlagInvoiceLineItem() {
  return useToastMutation(
    async ({ lineItemId, notes }: { lineItemId: string; notes?: string }) =>
      unwrapInvoiceResult(await flagInvoiceLineItem(lineItemId, notes)),
    {
      invalidate: [queryKeys.invoices.all],
      success: "Item flagged",
      error: "Failed to flag item",
    },
  )
}

export function useDeleteInvoice() {
  return useToastMutation(
    async (id: string) => unwrapInvoiceResult(await deleteInvoice(id)),
    {
      invalidate: [queryKeys.invoices.all],
      success: "Invoice deleted",
      error: "Failed to delete invoice",
    },
  )
}

export function useResolveInvoiceLineItem() {
  return useToastMutation(
    async (lineItemId: string) => unwrapInvoiceResult(await resolveInvoiceLineItem(lineItemId)),
    {
      invalidate: [queryKeys.invoices.all],
      success: "Item resolved",
      error: "Failed to resolve item",
    },
  )
}

export function useFlagInvoiceAsDisputed() {
  return useToastMutation(
    async (input: { invoiceId: string; note: string }) =>
      unwrapInvoiceResult(await flagInvoiceAsDisputed(input)),
    {
      invalidate: [queryKeys.invoices.all],
      success: "Invoice flagged as disputed",
      error: "Failed to flag invoice",
    },
  )
}

export function useResolveInvoiceDispute() {
  return useToastMutation(
    async (input: {
      invoiceId: string
      resolution: "resolved" | "rejected"
      note?: string
    }) => unwrapInvoiceResult(await resolveInvoiceDispute(input)),
    {
      invalidate: [queryKeys.invoices.all],
      success: "Dispute updated",
      error: "Failed to update dispute",
    },
  )
}
