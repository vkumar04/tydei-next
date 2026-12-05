import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  contractsPrimaryOwnedByVendor,
  invoiceDivisionVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import {
  invoiceValidationTotals,
  isInvoiceLevelFlag,
  type InvoiceFlag,
  type InvoiceLevelFlag,
} from "@/lib/invoices/validation"
import { VARIANCE_DISPLAY_TOLERANCE } from "@/lib/invoices/list-row"

export const VENDOR_INVOICE_LINE_SELECT = {
  id: true,
  isFlagged: true,
  totalLineCost: true,
  invoiceQuantity: true,
  contractPrice: true,
  varianceAmount: true,
  poExcessAmount: true,
  validationFlags: true,
  pricingContractId: true,
} satisfies Prisma.InvoiceLineItemSelect

export const VENDOR_INVOICE_SELECT = {
  id: true,
  invoiceNumber: true,
  invoiceDate: true,
  status: true,
  disputeStatus: true,
  disputeNote: true,
  totalInvoiceCost: true,
  createdAt: true,
  validatedAt: true,
  validationFlags: true,
  duplicateOfId: true,
  facility: { select: { id: true, name: true } },
  purchaseOrder: { select: { id: true, poNumber: true } },
  lineItems: { select: VENDOR_INVOICE_LINE_SELECT },
} satisfies Prisma.InvoiceSelect

export type VendorInvoiceSource = Prisma.InvoiceGetPayload<{ select: typeof VENDOR_INVOICE_SELECT }>

export interface VendorInvoiceRow {
  id: string
  invoiceNumber: string
  invoiceDate: Date
  status: string
  disputeStatus: VendorInvoiceSource["disputeStatus"]
  disputeNote: string | null
  totalInvoiceCost: number | null
  createdAt: Date
  facility: { id: string; name: string }
  purchaseOrder: { id: string; poNumber: string } | null
  lineItemCount: number
  validated: boolean
  pricingVisible: boolean
  flaggedCount: number | null
  totalContractCost: number | null
  variance: number | null
  variancePercent: number | null
  offContractAmount: number | null
  overPoAmount: number | null
  flags: InvoiceFlag[]
  hasFindings: boolean
}

export interface VendorInvoiceVisibility {
  primaryContractIds: ReadonlySet<string>
  visibleInvoiceIds: ReadonlySet<string>
}

const DUPLICATE_FLAGS: readonly InvoiceLevelFlag[] = ["duplicate_invoice", "possible_duplicate"]

export function vendorInvoicePricingVisible(
  inv: Pick<VendorInvoiceSource, "validatedAt" | "lineItems">,
  visibility: Pick<VendorInvoiceVisibility, "primaryContractIds">,
): boolean {
  if (inv.validatedAt === null) return false
  if (inv.lineItems.length === 0) return false
  return inv.lineItems.every(
    (li) => li.pricingContractId !== null && visibility.primaryContractIds.has(li.pricingContractId),
  )
}

export function vendorInvoiceRow(
  inv: VendorInvoiceSource,
  visibility: VendorInvoiceVisibility,
): VendorInvoiceRow {
  const validated = inv.validatedAt !== null
  const pricingVisible = vendorInvoicePricingVisible(inv, visibility)
  const duplicateVisible =
    inv.duplicateOfId !== null && visibility.visibleInvoiceIds.has(inv.duplicateOfId)
  const invoiceFlags = validated
    ? inv.validationFlags
        .filter(isInvoiceLevelFlag)
        .filter((f) => !DUPLICATE_FLAGS.includes(f) || duplicateVisible)
    : []
  const base = {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    invoiceDate: inv.invoiceDate,
    status: inv.status,
    disputeStatus: inv.disputeStatus,
    disputeNote: inv.disputeNote,
    totalInvoiceCost: inv.totalInvoiceCost === null ? null : Number(inv.totalInvoiceCost),
    createdAt: inv.createdAt,
    facility: inv.facility,
    purchaseOrder: inv.purchaseOrder,
    lineItemCount: inv.lineItems.length,
    validated,
  }
  if (!pricingVisible) {
    return {
      ...base,
      pricingVisible: false,
      flaggedCount: null,
      totalContractCost: null,
      variance: null,
      variancePercent: null,
      offContractAmount: null,
      overPoAmount: null,
      flags: invoiceFlags,
      hasFindings: invoiceFlags.length > 0,
    }
  }
  const totals = invoiceValidationTotals(
    inv.lineItems.map((li) => ({
      totalLineCost: Number(li.totalLineCost),
      invoiceQuantity: li.invoiceQuantity,
      contractPrice: li.contractPrice === null ? null : Number(li.contractPrice),
      varianceAmount: li.varianceAmount === null ? null : Number(li.varianceAmount),
      poExcessAmount: Number(li.poExcessAmount),
      flags: li.validationFlags,
    })),
  )
  const flags: InvoiceFlag[] = [...totals.lineFlags, ...invoiceFlags]
  return {
    ...base,
    pricingVisible: true,
    flaggedCount: inv.lineItems.filter((li) => li.isFlagged).length,
    totalContractCost: totals.contractTotal,
    variance: totals.priceVariance,
    variancePercent: totals.variancePercent,
    offContractAmount: totals.offContractAmount,
    overPoAmount: totals.overPoAmount,
    flags,
    hasFindings:
      flags.length > 0 || Math.abs(totals.priceVariance) > VARIANCE_DISPLAY_TOLERANCE,
  }
}

export async function gateVendorInvoicePricing(
  invoices: readonly VendorInvoiceSource[],
  vendorId: string,
  divisionIds: string[] | undefined,
): Promise<VendorInvoiceRow[]> {
  const contractIds = new Set<string>()
  const duplicateIds = new Set<string>()
  for (const inv of invoices) {
    for (const li of inv.lineItems) {
      if (li.pricingContractId !== null) contractIds.add(li.pricingContractId)
    }
    if (inv.duplicateOfId !== null) duplicateIds.add(inv.duplicateOfId)
  }
  const [primary, visibleDuplicates] = await Promise.all([
    contractIds.size === 0
      ? Promise.resolve([])
      : prisma.contract.findMany({
          where: {
            AND: [
              { id: { in: [...contractIds] } },
              contractsPrimaryOwnedByVendor(vendorId, divisionIds),
            ],
          },
          select: { id: true },
        }),
    duplicateIds.size === 0
      ? Promise.resolve([])
      : prisma.invoice.findMany({
          where: {
            AND: [
              { id: { in: [...duplicateIds] }, vendorId },
              invoiceDivisionVisibleWhere(vendorId, divisionIds),
            ],
          },
          select: { id: true },
        }),
  ])
  const visibility: VendorInvoiceVisibility = {
    primaryContractIds: new Set(primary.map((c) => c.id)),
    visibleInvoiceIds: new Set(visibleDuplicates.map((i) => i.id)),
  }
  return invoices.map((inv) => vendorInvoiceRow(inv, visibility))
}
