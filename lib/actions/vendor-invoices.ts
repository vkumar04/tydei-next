"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsOwnedByVendor,
  invoiceDivisionVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import {
  submitVendorInvoiceSchema,
  type SubmitVendorInvoiceInput,
} from "@/lib/validators/vendor-invoices"
import { recomputeAccrualsAfterInvoiceChange } from "@/lib/contracts/recompute/after-invoice-change"

export async function submitVendorInvoice(input: SubmitVendorInvoiceInput) {
  const { vendor, user, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  const data = submitVendorInvoiceSchema.parse(input)

  const hasRelationship =
    (await prisma.contract.count({
      where: {
        AND: [contractsOwnedByVendor(vendor.id, divisionIds), { facilityId: data.facilityId }],
      },
    })) > 0 ||
    (await prisma.purchaseOrder.count({
      where: { vendorId: vendor.id, facilityId: data.facilityId },
    })) > 0
  if (!hasRelationship) {
    throw new Error(
      "No relationship with this facility — invoices are only allowed at facilities you already serve.",
    )
  }

  const existing = await prisma.invoice.findFirst({
    where: {
      AND: [
        { vendorId: vendor.id, invoiceNumber: data.invoiceNumber },
        invoiceDivisionVisibleWhere(vendor.id, divisionIds),
      ],
    },
    select: { id: true },
  })
  if (existing) {
    throw new Error(
      `Invoice ${data.invoiceNumber} has already been submitted.`,
    )
  }

  const invoice = await prisma.invoice.create({
    data: {
      invoiceNumber: data.invoiceNumber,
      facilityId: data.facilityId,
      vendorId: vendor.id,
      invoiceDate: data.invoiceDate ? new Date(data.invoiceDate) : new Date(),
      totalInvoiceCost: data.totalAmount,
      notes: data.notes?.trim() || null,
      status: "submitted",
    },
  })

  await logAudit({
    userId: user.id,
    action: "invoice.submitted_by_vendor",
    entityType: "invoice",
    entityId: invoice.id,
    metadata: {
      invoiceNumber: data.invoiceNumber,
      vendorId: vendor.id,
      facilityId: data.facilityId,
      totalCost: data.totalAmount,
    },
  })

  await recomputeAccrualsAfterInvoiceChange(data.facilityId, [vendor.id])

  return serialize(invoice)
}
