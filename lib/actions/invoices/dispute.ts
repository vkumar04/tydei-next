"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"

export async function flagInvoiceAsDisputed(input: {
  invoiceId: string
  note: string
}) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const note = input.note?.trim() ?? ""
  if (note.length === 0) {
    throw new Error("Dispute note is required")
  }

  const existing = await prisma.invoice.findUnique({
    where: { id: input.invoiceId, facilityId: facility.id },
    select: { id: true, invoiceNumber: true, disputeStatus: true },
  })
  if (!existing) {
    throw new Error("Invoice not found")
  }
  if (existing.disputeStatus === "disputed") {
    throw new Error(
      "Invoice is already disputed — resolve the existing dispute first"
    )
  }

  const updated = await prisma.invoice.update({
    where: { id: existing.id },
    data: {
      disputeStatus: "disputed",
      disputeNote: note,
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

  revalidatePath("/dashboard/invoice-validation")

  return serialize(updated)
}

export async function resolveInvoiceDispute(input: {
  invoiceId: string
  resolution: "resolved" | "rejected"
  note?: string
}) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const existing = await prisma.invoice.findUnique({
    where: { id: input.invoiceId, facilityId: facility.id },
    select: {
      id: true,
      invoiceNumber: true,
      disputeStatus: true,
      disputeNote: true,
    },
  })
  if (!existing) {
    throw new Error("Invoice not found")
  }
  if (existing.disputeStatus !== "disputed") {
    throw new Error("Only disputed invoices can be resolved")
  }

  const resolutionNote = input.note?.trim()
  const combinedNote =
    resolutionNote && resolutionNote.length > 0
      ? `${existing.disputeNote ?? ""}\nResolution: ${resolutionNote}`.trim()
      : existing.disputeNote

  const updated = await prisma.invoice.update({
    where: { id: existing.id },
    data: {
      disputeStatus: input.resolution,
      disputeNote: combinedNote,
    },
  })

  const action =
    input.resolution === "resolved"
      ? "invoice.dispute_resolved"
      : "invoice.dispute_rejected"

  await logAudit({
    userId: user.id,
    action,
    entityType: "invoice",
    entityId: existing.id,
    metadata: {
      invoiceNumber: existing.invoiceNumber,
      resolution: input.resolution,
      hasNote: Boolean(resolutionNote && resolutionNote.length > 0),
    },
  })

  revalidatePath("/dashboard/invoice-validation")

  return serialize(updated)
}
