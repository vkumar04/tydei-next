"use server"

import { unstable_rethrow } from "next/navigation"
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsOwnedByVendor,
  invoiceDivisionVisibleWhere,
  purchaseOrderPrimaryVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import {
  submitVendorInvoiceSchema,
  type SubmitVendorInvoiceInput,
} from "@/lib/validators/vendor-invoices"
import { recomputeAccrualsAfterInvoiceChange } from "@/lib/contracts/recompute/after-invoice-change"
import type { SafeResult } from "@/lib/actions/safe-result"
import { failAction } from "@/lib/action-result"
import { findInvoiceNumberCollision, lockInvoiceNumber } from "@/lib/invoices/invoice-number"
import { InvoiceActionError, type InvoiceWriteResult } from "@/lib/invoices/action-types"
import { persistInvoiceValidation } from "@/lib/invoices/validation-store"
import { syncPricingErrorAlertsSafely } from "@/lib/alerts/invoice-pricing-alerts"
import { roundToCents } from "@/lib/money/round"
import { invoiceFiltersSchema, type InvoiceFilters } from "@/lib/validators/invoices"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { gateVendorInvoicePricing, VENDOR_INVOICE_SELECT } from "@/lib/invoices/vendor-rows"
import { loadVendorInvoiceSummary } from "@/lib/invoices/vendor-summary-load"

export async function getInvoicesForVendor(input?: Partial<InvoiceFilters>) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const filters = invoiceFiltersSchema.partial().parse(input ?? {})

  const conditions: Prisma.InvoiceWhereInput[] = [
    { vendorId: vendor.id },
    invoiceDivisionVisibleWhere(vendor.id, divisionIds),
  ]
  if (filters.status) conditions.push({ status: filters.status })

  const where: Prisma.InvoiceWhereInput = { AND: conditions }
  const page = filters.page ?? 1
  const pageSize = filters.pageSize ?? 20

  const [invoices, total, summary] = await Promise.all([
    prisma.invoice.findMany({
      where,
      select: VENDOR_INVOICE_SELECT,
      orderBy: [{ invoiceDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.invoice.count({ where }),
    loadVendorInvoiceSummary(vendor.id, divisionIds),
  ])

  const rows = await gateVendorInvoicePricing(invoices, vendor.id, divisionIds)
  return serialize({ invoices: rows, total, summary })
}

const SUBMITTED_RECOMPUTE_WARNING =
  "The invoice was submitted, but the facility's rebate figures could not be refreshed yet. They update on the next recompute; you do not need to resubmit."

export async function submitVendorInvoice(
  input: SubmitVendorInvoiceInput,
): Promise<SafeResult<InvoiceWriteResult>> {
  const ctx: { vendorId: string | null; facilityId: string | null } = {
    vendorId: null,
    facilityId: null,
  }
  try {
    const { vendor, user, divisionIds } = await requireVendorDivisionScope()
    ctx.vendorId = vendor.id
    await requireCanMutate()
    const data = submitVendorInvoiceSchema.parse(input)
    ctx.facilityId = data.facilityId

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
      throw new InvoiceActionError(
        "No relationship with this facility — invoices are only allowed at facilities you already serve.",
      )
    }

    const invoiceDate = data.invoiceDate ? new Date(data.invoiceDate) : new Date()
    if (Number.isNaN(invoiceDate.getTime())) {
      throw new InvoiceActionError(`Invoice date "${data.invoiceDate}" is not a valid date`)
    }

    let purchaseOrderId: string | null = null
    const poNumber = data.poNumber?.trim()
    if (poNumber) {
      const po = await prisma.purchaseOrder.findFirst({
        where: {
          AND: [
            { facilityId: data.facilityId, poNumber },
            purchaseOrderPrimaryVisibleWhere(vendor.id, divisionIds),
          ],
        },
        select: { id: true },
      })
      if (!po) {
        throw new InvoiceActionError(
          `Purchase order "${poNumber}" was not found among your purchase orders at this facility. Clear the PO number to submit without a PO link.`,
        )
      }
      purchaseOrderId = po.id
    }

    const lines = data.lineItems ?? []
    const lineTotal = roundToCents(
      lines.reduce((sum, li) => sum + li.invoicePrice * li.invoiceQuantity, 0),
    )

    const invoice = await prisma.$transaction(async (tx) => {
      await lockInvoiceNumber(tx, data.facilityId, vendor.id, data.invoiceNumber)
      const existing = await findInvoiceNumberCollision(tx, {
        facilityId: data.facilityId,
        vendorId: vendor.id,
        invoiceNumber: data.invoiceNumber,
        scope: invoiceDivisionVisibleWhere(vendor.id, divisionIds),
      })
      if (existing) {
        throw new InvoiceActionError(
          `Invoice ${data.invoiceNumber} has already been submitted to this facility.`,
        )
      }
      return tx.invoice.create({
        data: {
          invoiceNumber: data.invoiceNumber,
          facilityId: data.facilityId,
          vendorId: vendor.id,
          purchaseOrderId,
          invoiceDate,
          totalInvoiceCost: lines.length > 0 ? lineTotal : data.totalAmount,
          statedTotal: data.totalAmount,
          notes: data.notes?.trim() || null,
          status: "submitted",
          lineItems: {
            create: lines.map((li) => ({
              inventoryDescription: li.inventoryDescription,
              vendorItemNo: li.vendorItemNo,
              uom: li.uom ? li.uom.toUpperCase() : null,
              invoicePrice: li.invoicePrice,
              invoiceQuantity: li.invoiceQuantity,
              totalLineCost: roundToCents(li.invoicePrice * li.invoiceQuantity),
            })),
          },
        },
        select: { id: true, invoiceNumber: true, status: true },
      })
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
        lineItemCount: lines.length,
        purchaseOrderId,
      },
    })

    try {
      await persistInvoiceValidation(invoice.id, data.facilityId)
    } catch (err) {
      console.error("[submitVendorInvoice] validation persist failed", err, {
        vendorId: vendor.id,
        facilityId: data.facilityId,
        invoiceId: invoice.id,
      })
    }

    await syncPricingErrorAlertsSafely("submitVendorInvoice", data.facilityId)
    let warning: string | undefined
    try {
      await recomputeAccrualsAfterInvoiceChange(data.facilityId, [vendor.id])
    } catch (err) {
      console.error("[submitVendorInvoice] accrual recompute failed after submit", err, {
        vendorId: vendor.id,
        facilityId: data.facilityId,
        invoiceId: invoice.id,
      })
      warning = SUBMITTED_RECOMPUTE_WARNING
    }
    revalidatePath("/vendor/invoices")
    revalidatePath("/dashboard/invoice-validation")

    return {
      ok: true,
      data: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        status: invoice.status,
        ...(warning ? { warning } : {}),
      },
    }
  } catch (err) {
    unstable_rethrow(err)
    return failAction(
      "[submitVendorInvoice]",
      err,
      "The invoice could not be submitted. Try again, or contact support if it keeps failing.",
      ctx,
    )
  }
}
