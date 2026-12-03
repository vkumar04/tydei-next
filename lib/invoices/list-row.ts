import {
  invoiceValidationTotals,
  isInvoiceLevelFlag,
  type InvoiceFlag,
  type InvoiceLevelFlag,
  type InvoiceLineFlag,
} from "@/lib/invoices/validation"
import {
  isApprovedStatus,
  isAwaitingReview,
  isDisputeOpen,
  isReviewOpen,
  isVoidStatus,
} from "@/lib/invoices/status"
import { roundToCents } from "@/lib/money/round"

export interface StoredInvoiceForRow {
  status: string
  disputeStatus: string
  totalInvoiceCost: number | null
  validatedAt: Date | string | null
  validationFlags: readonly string[]
  lineItems: ReadonlyArray<{
    isFlagged: boolean
    totalLineCost: number
    invoiceQuantity: number
    contractPrice: number | null
    varianceAmount: number | null
    poExcessAmount: number
    validationFlags: readonly string[]
  }>
}

export interface InvoiceRowValidation {
  validated: boolean
  lineItemCount: number
  flaggedCount: number
  totalContractCost: number | null
  variance: number
  variancePercent: number
  overcharge: number
  overchargeContractBase: number
  offContractAmount: number
  ambiguousAmount: number
  overPoAmount: number
  billedOver: number
  lineFlags: InvoiceLineFlag[]
  invoiceFlags: InvoiceLevelFlag[]
  flags: InvoiceFlag[]
  hasFindings: boolean
}

export const VARIANCE_DISPLAY_TOLERANCE = 0.01

export function invoiceRowValidation(invoice: StoredInvoiceForRow): InvoiceRowValidation {
  const validated = invoice.validatedAt !== null
  const lineItemCount = invoice.lineItems.length
  const flaggedCount = invoice.lineItems.filter((li) => li.isFlagged).length
  if (!validated) {
    return {
      validated,
      lineItemCount,
      flaggedCount,
      totalContractCost: null,
      variance: 0,
      variancePercent: 0,
      overcharge: 0,
      overchargeContractBase: 0,
      offContractAmount: 0,
      ambiguousAmount: 0,
      overPoAmount: 0,
      billedOver: 0,
      lineFlags: [],
      invoiceFlags: [],
      flags: [],
      hasFindings: false,
    }
  }
  const totals = invoiceValidationTotals(
    invoice.lineItems.map((li) => ({
      totalLineCost: li.totalLineCost,
      invoiceQuantity: li.invoiceQuantity,
      contractPrice: li.contractPrice,
      varianceAmount: li.varianceAmount,
      poExcessAmount: li.poExcessAmount,
      flags: li.validationFlags,
    })),
  )
  const invoiceFlags = invoice.validationFlags.filter(isInvoiceLevelFlag)
  const flags: InvoiceFlag[] = [...totals.lineFlags, ...invoiceFlags]
  return {
    validated,
    lineItemCount,
    flaggedCount,
    totalContractCost: totals.contractTotal,
    variance: totals.priceVariance,
    variancePercent: totals.variancePercent,
    overcharge: totals.overcharge,
    overchargeContractBase: totals.overchargeContractBase,
    offContractAmount: totals.offContractAmount,
    ambiguousAmount: totals.ambiguousAmount,
    overPoAmount: totals.overPoAmount,
    billedOver: totals.billedOver,
    lineFlags: totals.lineFlags,
    invoiceFlags,
    flags,
    hasFindings:
      flags.length > 0 || Math.abs(totals.priceVariance) > VARIANCE_DISPLAY_TOLERANCE,
  }
}

export interface InvoiceSummaryStats {
  totalInvoices: number
  totalInvoiced: number
  awaitingReview: number
  awaitingWithFindings: number
  notValidated: number
  flagged: number
  approved: number
  disputed: number
  flaggedVariance: number
  flaggedVariancePercent: number
  recovered: number
}

export function summarizeInvoices(all: readonly StoredInvoiceForRow[]): InvoiceSummaryStats {
  const invoices = all.filter((inv) => !isVoidStatus(inv.status))
  let totalInvoiced = 0
  let awaitingReview = 0
  let awaitingWithFindings = 0
  let notValidated = 0
  let flagged = 0
  let approved = 0
  let disputed = 0
  let flaggedVariance = 0
  let overcharge = 0
  let overchargeBase = 0
  let recovered = 0

  for (const inv of invoices) {
    totalInvoiced += inv.totalInvoiceCost ?? 0
    const row = invoiceRowValidation(inv)
    const awaiting = isAwaitingReview(inv.status)
    if (awaiting) awaitingReview++
    if (!row.validated) notValidated++
    if (row.hasFindings) flagged++
    if (awaiting && row.hasFindings) awaitingWithFindings++
    if (isApprovedStatus(inv.status)) approved++
    if (isDisputeOpen(inv.disputeStatus) || inv.status === "disputed") disputed++
    const billedOver = row.billedOver
    if (isReviewOpen(inv)) {
      flaggedVariance += billedOver
      overcharge += row.overcharge
      overchargeBase += row.overchargeContractBase
    }
    if (inv.disputeStatus === "resolved") recovered += billedOver
  }

  return {
    totalInvoices: invoices.length,
    totalInvoiced: roundToCents(totalInvoiced),
    awaitingReview,
    awaitingWithFindings,
    notValidated,
    flagged,
    approved,
    disputed,
    flaggedVariance: roundToCents(flaggedVariance),
    flaggedVariancePercent: overchargeBase > 0 ? (overcharge / overchargeBase) * 100 : 0,
    recovered: roundToCents(recovered),
  }
}
