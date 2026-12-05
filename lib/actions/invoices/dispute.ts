"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { InvoiceActionError, type InvoiceDisputeResult } from "@/lib/invoices/action-types"
import { syncPricingErrorAlertsSafely } from "@/lib/alerts/invoice-pricing-alerts"
import { isVoidStatus, VOID_INVOICE_LOCKED_MESSAGE } from "@/lib/invoices/status"

export async function flagInvoiceAsDisputed(input: {
  invoiceId: string
  note: string
}): Promise<SafeResult<InvoiceDisputeResult>> {
  const ctx: { facilityId: string | null; invoiceId: string } = {
    facilityId: null,
    invoiceId: input.invoiceId,
  }
  return toSafeResult("flagInvoiceAsDisputed", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()

    const note = input.note?.trim() ?? ""
    if (note.length === 0) {
      throw new InvoiceActionError("Dispute note is required")
    }

    const existing = await prisma.invoice.findUnique({
      where: { id: input.invoiceId, facilityId: facility.id },
      select: { id: true, invoiceNumber: true, disputeStatus: true, status: true },
    })
    if (!existing) {
      throw new InvoiceActionError("Invoice not found")
    }
    if (isVoidStatus(existing.status)) {
      throw new InvoiceActionError(VOID_INVOICE_LOCKED_MESSAGE)
    }
    if (existing.disputeStatus === "disputed") {
      throw new InvoiceActionError(
        "Invoice is already disputed — resolve the existing dispute first",
      )
    }

    await prisma.invoice.update({
      where: { id: existing.id, facilityId: facility.id },
      data: {
        disputeStatus: "disputed",
        disputeNote: note,
        disputeResolutionNote: null,
        disputeAt: new Date(),
      },
    })

    await logAudit({
      userId: user.id,
      action: "invoice.flagged_disputed",
      entityType: "invoice",
      entityId: existing.id,
      metadata: {
        invoiceNumber: existing.invoiceNumber,
        noteLength: note.length,
      },
    })
    await syncPricingErrorAlertsSafely("flagInvoiceAsDisputed", facility.id)

    revalidatePath("/dashboard/invoice-validation")
    revalidatePath(`/dashboard/invoice-validation/${existing.id}`)
    revalidatePath("/vendor/invoices")

    return { id: existing.id, invoiceNumber: existing.invoiceNumber, disputeStatus: "disputed" }
  })
}

export async function resolveInvoiceDispute(input: {
  invoiceId: string
  resolution: "resolved" | "rejected"
  note?: string
}): Promise<SafeResult<InvoiceDisputeResult>> {
  const ctx: { facilityId: string | null; invoiceId: string } = {
    facilityId: null,
    invoiceId: input.invoiceId,
  }
  return toSafeResult("resolveInvoiceDispute", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()

    if (input.resolution !== "resolved" && input.resolution !== "rejected") {
      throw new InvoiceActionError("Unknown dispute resolution")
    }

    const existing = await prisma.invoice.findUnique({
      where: { id: input.invoiceId, facilityId: facility.id },
      select: {
        id: true,
        invoiceNumber: true,
        disputeStatus: true,
        status: true,
      },
    })
    if (!existing) {
      throw new InvoiceActionError("Invoice not found")
    }
    if (isVoidStatus(existing.status)) {
      throw new InvoiceActionError(VOID_INVOICE_LOCKED_MESSAGE)
    }
    if (existing.disputeStatus !== "disputed") {
      throw new InvoiceActionError("Only disputed invoices can be resolved")
    }

    const resolutionNote = input.note?.trim()

    await prisma.invoice.update({
      where: { id: existing.id, facilityId: facility.id },
      data: {
        disputeStatus: input.resolution,
        disputeResolutionNote: resolutionNote && resolutionNote.length > 0 ? resolutionNote : null,
      },
    })

    await logAudit({
      userId: user.id,
      action:
        input.resolution === "resolved"
          ? "invoice.dispute_resolved"
          : "invoice.dispute_rejected",
      entityType: "invoice",
      entityId: existing.id,
      metadata: {
        invoiceNumber: existing.invoiceNumber,
        resolution: input.resolution,
        hasNote: Boolean(resolutionNote && resolutionNote.length > 0),
      },
    })
    await syncPricingErrorAlertsSafely("resolveInvoiceDispute", facility.id)

    revalidatePath("/dashboard/invoice-validation")
    revalidatePath(`/dashboard/invoice-validation/${existing.id}`)
    revalidatePath("/vendor/invoices")

    return {
      id: existing.id,
      invoiceNumber: existing.invoiceNumber,
      disputeStatus: input.resolution,
    }
  })
}
