"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { invoiceDivisionVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import {
  importInvoiceSchema,
  invoiceFiltersSchema,
  type ImportInvoiceInput,
  type InvoiceFilters,
} from "@/lib/validators/invoices"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { roundToCents } from "@/lib/money/round"
import { recomputeAccrualsAfterInvoiceChange } from "@/lib/contracts/recompute/after-invoice-change"
import { humanizeActionError, toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import {
  InvoiceActionError,
  type InvoiceImportResult,
  type InvoiceRevalidateAllResult,
  type InvoiceRevalidateResult,
  type InvoiceWriteResult,
  type PurchaseOrderLookup,
} from "@/lib/invoices/action-types"
import {
  computeInvoiceValidation,
  persistInvoiceValidation,
  type InvoiceValidationResult,
} from "@/lib/invoices/validation-store"
import {
  invoiceRowValidation,
  summarizeInvoices,
  type StoredInvoiceForRow,
} from "@/lib/invoices/list-row"
import { isApprovedStatus, isAwaitingReview, isDisputeOpen } from "@/lib/invoices/status"
import { syncPricingErrorAlertsSafely } from "@/lib/alerts/invoice-pricing-alerts"
import { formatCalendarDate } from "@/lib/formatting"

const ROW_LINE_SELECT = {
  id: true,
  isFlagged: true,
  totalLineCost: true,
  invoiceQuantity: true,
  contractPrice: true,
  varianceAmount: true,
  poExcessAmount: true,
  validationFlags: true,
} satisfies Prisma.InvoiceLineItemSelect

const LIST_INCLUDE = {
  vendor: { select: { id: true, name: true } },
  facility: { select: { id: true, name: true } },
  purchaseOrder: { select: { id: true, poNumber: true } },
  lineItems: { select: ROW_LINE_SELECT },
} satisfies Prisma.InvoiceInclude

type ListInvoice = Prisma.InvoiceGetPayload<{ include: typeof LIST_INCLUDE }>

type RowSource = Pick<
  ListInvoice,
  "status" | "disputeStatus" | "totalInvoiceCost" | "validatedAt" | "validationFlags"
> & { lineItems: Prisma.InvoiceLineItemGetPayload<{ select: typeof ROW_LINE_SELECT }>[] }

function toStoredRow(inv: RowSource): StoredInvoiceForRow {
  return {
    status: inv.status,
    disputeStatus: inv.disputeStatus,
    totalInvoiceCost: inv.totalInvoiceCost === null ? null : Number(inv.totalInvoiceCost),
    validatedAt: inv.validatedAt,
    validationFlags: inv.validationFlags,
    lineItems: inv.lineItems.map((li) => ({
      isFlagged: li.isFlagged,
      totalLineCost: Number(li.totalLineCost),
      invoiceQuantity: li.invoiceQuantity,
      contractPrice: li.contractPrice === null ? null : Number(li.contractPrice),
      varianceAmount: li.varianceAmount === null ? null : Number(li.varianceAmount),
      poExcessAmount: Number(li.poExcessAmount),
      validationFlags: li.validationFlags,
    })),
  }
}

function toListRow(inv: ListInvoice) {
  const { lineItems: _lineItems, ...rest } = inv
  return { ...rest, ...invoiceRowValidation(toStoredRow(inv)) }
}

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

  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      include: LIST_INCLUDE,
      orderBy: [{ invoiceDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.invoice.count({ where }),
  ])

  return serialize({ invoices: invoices.map(toListRow), total })
}

export async function getInvoices(input: InvoiceFilters) {
  const { facility } = await requireFacility()
  const filters = invoiceFiltersSchema.parse(input)

  const conditions: Prisma.InvoiceWhereInput[] = [{ facilityId: facility.id }]
  if (filters.vendorId) conditions.push({ vendorId: filters.vendorId })
  if (filters.status) conditions.push({ status: filters.status })

  const where: Prisma.InvoiceWhereInput = { AND: conditions }
  const page = filters.page ?? 1
  const pageSize = filters.pageSize ?? 20

  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      include: LIST_INCLUDE,
      orderBy: [{ invoiceDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.invoice.count({ where }),
  ])

  return serialize({ invoices: invoices.map(toListRow), total })
}

export async function getInvoiceSummary(_facilityId?: string) {
  const { facility } = await requireFacility()

  const invoices = await prisma.invoice.findMany({
    where: { facilityId: facility.id },
    select: {
      status: true,
      disputeStatus: true,
      totalInvoiceCost: true,
      validatedAt: true,
      validationFlags: true,
      lineItems: { select: ROW_LINE_SELECT },
    },
  })

  return serialize(summarizeInvoices(invoices.map(toStoredRow)))
}

export async function getInvoice(id: string) {
  const { facility } = await requireFacility()

  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id, facilityId: facility.id },
    include: {
      vendor: { select: { id: true, name: true } },
      facility: { select: { id: true, name: true } },
      purchaseOrder: { select: { id: true, poNumber: true } },
      lineItems: { orderBy: { createdAt: "asc" } },
    },
  })
  return serialize(invoice)
}

export async function lookupInvoicePurchaseOrders(
  poNumbers: string[],
): Promise<PurchaseOrderLookup[]> {
  const { facility } = await requireFacility()
  const wanted = [...new Set(poNumbers.map((n) => n.trim()).filter((n) => n.length > 0))].slice(
    0,
    500,
  )
  if (wanted.length === 0) return []
  const found = await prisma.purchaseOrder.findMany({
    where: { facilityId: facility.id, poNumber: { in: wanted } },
    select: { poNumber: true, vendorId: true },
  })
  const byNumber = new Map(found.map((po) => [po.poNumber, po.vendorId]))
  return wanted.map((poNumber) => ({
    poNumber,
    found: byNumber.has(poNumber),
    vendorId: byNumber.get(poNumber) ?? null,
  }))
}

async function resolvePurchaseOrderId(
  facilityId: string,
  data: ReturnType<typeof importInvoiceSchema.parse>,
): Promise<string | undefined> {
  if (data.purchaseOrderId) {
    const po = await prisma.purchaseOrder.findFirst({
      where: { id: data.purchaseOrderId, facilityId },
      select: { id: true, vendorId: true },
    })
    if (!po) {
      throw new InvoiceActionError("Purchase order not found or not owned by this facility")
    }
    if (po.vendorId !== data.vendorId) {
      throw new InvoiceActionError("That purchase order belongs to a different vendor")
    }
    return po.id
  }
  const poNumber = data.poNumber?.trim()
  if (!poNumber) return undefined
  const po = await prisma.purchaseOrder.findFirst({
    where: { facilityId, poNumber },
    select: { id: true, vendorId: true },
  })
  if (!po) {
    if (data.unlinkMissingPo) return undefined
    throw new InvoiceActionError(
      `Purchase order "${poNumber}" was not found for this facility. Clear the PO number to import without a PO link.`,
    )
  }
  if (po.vendorId !== data.vendorId) {
    throw new InvoiceActionError(`PO "${poNumber}" belongs to a different vendor`)
  }
  return po.id
}

function validationFlags(result: InvoiceValidationResult) {
  return [...result.totals.lineFlags, ...result.invoiceFlags]
}

export async function importInvoice(
  input: ImportInvoiceInput,
): Promise<SafeResult<InvoiceImportResult>> {
  const ctx: { facilityId: string | null; invoiceNumber: string | null } = {
    facilityId: null,
    invoiceNumber: null,
  }
  return toSafeResult("importInvoice", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()
    const data = importInvoiceSchema.parse(input)
    const invoiceNumber = data.invoiceNumber.trim()
    ctx.invoiceNumber = invoiceNumber
    if (!invoiceNumber) throw new InvoiceActionError("Invoice number is required")
    const invoiceDate = new Date(data.invoiceDate)
    if (Number.isNaN(invoiceDate.getTime())) {
      throw new InvoiceActionError(`Invoice date "${data.invoiceDate}" is not a valid date`)
    }

    const vendor = await prisma.vendor.findUnique({
      where: { id: data.vendorId },
      select: { id: true },
    })
    if (!vendor) throw new InvoiceActionError("Vendor not found")

    const purchaseOrderId = await resolvePurchaseOrderId(facility.id, data)

    const duplicate = await prisma.invoice.findFirst({
      where: {
        facilityId: facility.id,
        vendorId: data.vendorId,
        invoiceNumber: insensitiveEquals(invoiceNumber),
      },
      select: { invoiceNumber: true, invoiceDate: true },
      orderBy: { createdAt: "asc" },
    })
    if (duplicate) {
      throw new InvoiceActionError(
        `Invoice ${duplicate.invoiceNumber} from this vendor already exists (dated ${formatCalendarDate(duplicate.invoiceDate)}). Duplicate invoices are not imported.`,
      )
    }

    const lineSum = data.lineItems.reduce(
      (sum, item) => sum + item.invoicePrice * item.invoiceQuantity,
      0,
    )
    const taxAmount = data.taxAmount ?? 0
    const shippingAmount = data.shippingAmount ?? 0
    const discountAmount = data.discountAmount ?? 0
    const totalCost = roundToCents(lineSum + taxAmount + shippingAmount - discountAmount)

    const invoice = await prisma.invoice.create({
      data: {
        invoiceNumber,
        facilityId: facility.id,
        vendorId: data.vendorId,
        purchaseOrderId,
        invoiceDate,
        totalInvoiceCost: totalCost,
        statedTotal: data.statedTotal ?? null,
        taxAmount,
        shippingAmount,
        discountAmount,
        notes: data.notes?.trim() || null,
        status: "pending",
        lineItems: {
          create: data.lineItems.map((item) => ({
            inventoryDescription: item.inventoryDescription,
            vendorItemNo: item.vendorItemNo,
            uom: item.uom ? item.uom.toUpperCase() : null,
            invoicePrice: item.invoicePrice,
            invoiceQuantity: item.invoiceQuantity,
            totalLineCost: roundToCents(item.invoicePrice * item.invoiceQuantity),
          })),
        },
      },
      select: { id: true, invoiceNumber: true, status: true, vendorId: true },
    })

    await logAudit({
      userId: user.id,
      action: "invoice.imported",
      entityType: "invoice",
      entityId: invoice.id,
      metadata: { invoiceNumber, lineItemCount: data.lineItems.length, totalCost },
    })

    let findingCount = 0
    let flags: InvoiceImportResult["flags"] = []
    let validationError: string | null = null
    try {
      const validation = await persistInvoiceValidation(invoice.id, facility.id)
      findingCount = validation.discrepancyCount
      flags = validationFlags(validation)
    } catch (err) {
      console.error("[importInvoice] validation persist failed", err, {
        facilityId: facility.id,
        invoiceId: invoice.id,
      })
      validationError = humanizeActionError(err, "Invoice validation")
    }

    await syncPricingErrorAlertsSafely("importInvoice", facility.id)
    await recomputeAccrualsAfterInvoiceChange(facility.id, [invoice.vendorId])
    revalidatePath("/dashboard/invoice-validation")

    return {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      findingCount,
      flags,
      validationError,
    }
  })
}

export async function validateInvoice(id: string) {
  const { facility } = await requireFacility()
  const result = await computeInvoiceValidation(id, facility.id)
  return serialize(result)
}

export async function revalidateInvoice(
  id: string,
): Promise<SafeResult<InvoiceRevalidateResult>> {
  const ctx: { facilityId: string | null; invoiceId: string } = { facilityId: null, invoiceId: id }
  return toSafeResult("revalidateInvoice", ctx, async () => {
    const { facility } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()

    const result = await persistInvoiceValidation(id, facility.id)
    await syncPricingErrorAlertsSafely("revalidateInvoice", facility.id)

    revalidatePath("/dashboard/invoice-validation")
    revalidatePath(`/dashboard/invoice-validation/${id}`)

    return {
      invoiceId: id,
      lineItemsUpdated: result.lineItems.length,
      findingCount: result.discrepancyCount,
      flags: validationFlags(result),
    }
  })
}

export async function revalidateAllInvoices(): Promise<SafeResult<InvoiceRevalidateAllResult>> {
  const ctx: { facilityId: string | null } = { facilityId: null }
  return toSafeResult("revalidateAllInvoices", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()

    const invoices = await prisma.invoice.findMany({
      where: {
        facilityId: facility.id,
        OR: [{ validatedAt: null }, { status: { in: ["pending", "submitted"] } }],
      },
      select: { id: true, invoiceNumber: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })

    const failures: InvoiceRevalidateAllResult["failures"] = []
    let invoicesProcessed = 0
    for (const inv of invoices) {
      try {
        await persistInvoiceValidation(inv.id, facility.id)
        invoicesProcessed++
      } catch (err) {
        console.error("[revalidateAllInvoices] validation persist failed", err, {
          facilityId: facility.id,
          invoiceId: inv.id,
        })
        failures.push({
          invoiceNumber: inv.invoiceNumber,
          error: humanizeActionError(err, "Invoice validation"),
        })
      }
    }

    await syncPricingErrorAlertsSafely("revalidateAllInvoices", facility.id)
    await logAudit({
      userId: user.id,
      action: "invoice.revalidated_all",
      entityType: "invoice",
      metadata: { invoicesProcessed, failed: failures.length },
    })
    revalidatePath("/dashboard/invoice-validation")

    return { invoicesProcessed, failures }
  })
}

export async function approveInvoice(
  invoiceId: string,
): Promise<SafeResult<InvoiceWriteResult>> {
  const ctx: { facilityId: string | null; invoiceId: string } = { facilityId: null, invoiceId }
  return toSafeResult("approveInvoice", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()

    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, facilityId: facility.id },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        disputeStatus: true,
        _count: { select: { lineItems: { where: { isFlagged: true } } } },
      },
    })
    if (!invoice) throw new InvoiceActionError("Invoice not found")
    if (!isAwaitingReview(invoice.status)) {
      throw new InvoiceActionError("Only invoices awaiting review can be approved")
    }
    if (isDisputeOpen(invoice.disputeStatus)) {
      throw new InvoiceActionError(
        `Invoice ${invoice.invoiceNumber} has an open dispute. Resolve or reject the dispute before approving.`,
      )
    }
    const flaggedLines = invoice._count.lineItems
    if (flaggedLines > 0) {
      throw new InvoiceActionError(
        `Invoice ${invoice.invoiceNumber} has ${flaggedLines} flagged line${flaggedLines === 1 ? "" : "s"}. Resolve the flagged lines before approving.`,
      )
    }

    const updated = await prisma.invoice.updateMany({
      where: {
        id: invoice.id,
        facilityId: facility.id,
        status: invoice.status,
        disputeStatus: { not: "disputed" },
      },
      data: { status: "verified" },
    })
    if (updated.count === 0) {
      throw new InvoiceActionError("The invoice changed while it was being approved. Reload and try again.")
    }

    await logAudit({
      userId: user.id,
      action: "invoice.approved",
      entityType: "invoice",
      entityId: invoice.id,
      metadata: { invoiceNumber: invoice.invoiceNumber, previousStatus: invoice.status },
    })
    await syncPricingErrorAlertsSafely("approveInvoice", facility.id)

    revalidatePath("/dashboard/invoice-validation")
    revalidatePath(`/dashboard/invoice-validation/${invoice.id}`)
    revalidatePath("/vendor/invoices")

    return { id: invoice.id, invoiceNumber: invoice.invoiceNumber, status: "verified" }
  })
}

export async function markInvoicePaid(
  invoiceId: string,
): Promise<SafeResult<InvoiceWriteResult>> {
  const ctx: { facilityId: string | null; invoiceId: string } = { facilityId: null, invoiceId }
  return toSafeResult("markInvoicePaid", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()

    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, facilityId: facility.id },
      select: { id: true, invoiceNumber: true, status: true, disputeStatus: true },
    })
    if (!invoice) throw new InvoiceActionError("Invoice not found")
    if (!isApprovedStatus(invoice.status)) {
      throw new InvoiceActionError("Only approved invoices can be marked paid")
    }
    if (isDisputeOpen(invoice.disputeStatus)) {
      throw new InvoiceActionError(
        `Invoice ${invoice.invoiceNumber} has an open dispute. Resolve or reject the dispute before marking it paid.`,
      )
    }

    const updated = await prisma.invoice.updateMany({
      where: { id: invoice.id, facilityId: facility.id, status: invoice.status },
      data: { status: "paid", paidAt: new Date() },
    })
    if (updated.count === 0) {
      throw new InvoiceActionError("The invoice changed while it was being updated. Reload and try again.")
    }

    await logAudit({
      userId: user.id,
      action: "invoice.marked_paid",
      entityType: "invoice",
      entityId: invoice.id,
      metadata: { invoiceNumber: invoice.invoiceNumber },
    })

    revalidatePath("/dashboard/invoice-validation")
    revalidatePath(`/dashboard/invoice-validation/${invoice.id}`)
    revalidatePath("/vendor/invoices")

    return { id: invoice.id, invoiceNumber: invoice.invoiceNumber, status: "paid" }
  })
}

async function writeLineFlag(
  facilityId: string,
  userId: string,
  lineItemId: string,
  flagged: boolean,
  notes: string | undefined,
): Promise<{ lineItemId: string; invoiceId: string }> {
  const line = await prisma.invoiceLineItem.findFirst({
    where: { id: lineItemId, invoice: { facilityId } },
    select: {
      id: true,
      invoiceId: true,
      vendorItemNo: true,
      isFlagged: true,
      invoice: { select: { invoiceNumber: true } },
    },
  })
  if (!line) throw new InvoiceActionError("Invoice line not found")

  const trimmed = notes?.trim()
  await prisma.invoiceLineItem.update({
    where: { id: line.id, invoice: { facilityId } },
    data: { isFlagged: flagged, ...(flagged && trimmed ? { notes: trimmed } : {}) },
  })

  await logAudit({
    userId,
    action: flagged ? "invoice.line_flagged" : "invoice.line_resolved",
    entityType: "invoice",
    entityId: line.invoiceId,
    metadata: {
      invoiceNumber: line.invoice.invoiceNumber,
      lineItemId: line.id,
      vendorItemNo: line.vendorItemNo,
      wasFlagged: line.isFlagged,
      noteLength: trimmed?.length ?? 0,
    },
  })

  revalidatePath("/dashboard/invoice-validation")
  revalidatePath(`/dashboard/invoice-validation/${line.invoiceId}`)

  return { lineItemId: line.id, invoiceId: line.invoiceId }
}

export async function flagInvoiceLineItem(
  lineItemId: string,
  notes?: string,
): Promise<SafeResult<{ lineItemId: string; invoiceId: string }>> {
  const ctx: { facilityId: string | null; lineItemId: string } = { facilityId: null, lineItemId }
  return toSafeResult("flagInvoiceLineItem", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()
    return writeLineFlag(facility.id, user.id, lineItemId, true, notes)
  })
}

export async function resolveInvoiceLineItem(
  lineItemId: string,
): Promise<SafeResult<{ lineItemId: string; invoiceId: string }>> {
  const ctx: { facilityId: string | null; lineItemId: string } = { facilityId: null, lineItemId }
  return toSafeResult("resolveInvoiceLineItem", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()
    return writeLineFlag(facility.id, user.id, lineItemId, false, undefined)
  })
}

export async function deleteInvoice(id: string): Promise<SafeResult<{ id: string }>> {
  const ctx: { facilityId: string | null; invoiceId: string } = { facilityId: null, invoiceId: id }
  return toSafeResult("deleteInvoice", ctx, async () => {
    const { facility, user } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()

    const invoice = await prisma.invoice.findFirst({
      where: { id, facilityId: facility.id },
      select: { id: true, invoiceNumber: true, status: true, vendorId: true },
    })
    if (!invoice) throw new InvoiceActionError("Invoice not found")
    if (invoice.status !== "draft") {
      throw new InvoiceActionError("Only draft invoices can be deleted")
    }

    await prisma.invoice.deleteMany({ where: { id: invoice.id, facilityId: facility.id } })

    await logAudit({
      userId: user.id,
      action: "invoice.deleted",
      entityType: "invoice",
      entityId: id,
      metadata: { invoiceNumber: invoice.invoiceNumber },
    })

    await syncPricingErrorAlertsSafely("deleteInvoice", facility.id)
    await recomputeAccrualsAfterInvoiceChange(facility.id, [invoice.vendorId])
    revalidatePath("/dashboard/invoice-validation")

    return { id }
  })
}
