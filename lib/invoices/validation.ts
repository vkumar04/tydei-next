import { computeCogSavings } from "@/lib/cog/savings"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { severityFor, type VarianceSeverity } from "@/lib/contracts/price-variance"
import { roundToCents } from "@/lib/money/round"

export const INVOICE_LINE_FLAGS = [
  "price_variance",
  "off_contract",
  "uom_mismatch",
  "quantity_over_po",
] as const

export type InvoiceLineFlag = (typeof INVOICE_LINE_FLAGS)[number]

export const INVOICE_LEVEL_FLAGS = [
  "duplicate_invoice",
  "possible_duplicate",
  "total_mismatch",
] as const

export type InvoiceLevelFlag = (typeof INVOICE_LEVEL_FLAGS)[number]

export type InvoiceFlag = InvoiceLineFlag | InvoiceLevelFlag

export const INVOICE_FLAG_LABEL: Record<InvoiceFlag, string> = {
  price_variance: "Price variance",
  off_contract: "Off-contract",
  uom_mismatch: "Unit mismatch",
  quantity_over_po: "Over PO quantity",
  duplicate_invoice: "Duplicate",
  possible_duplicate: "Possible duplicate",
  total_mismatch: "Total mismatch",
}

export const MAX_STORED_VARIANCE_PERCENT = 9_999_999.99
export const TOTAL_MISMATCH_TOLERANCE = 0.01

export type ContractSource = "po_line" | "po" | "only_contract" | "closest_price"

export const CONTRACT_SOURCE_LABEL: Record<ContractSource, string> = {
  po_line: "PO line's contract",
  po: "PO's contract",
  only_contract: "Only contract with this item",
  closest_price: "Closest contract price",
}

export interface ValidationLineInput {
  id: string
  vendorItemNo: string | null
  invoicePrice: number
  invoiceQuantity: number
  uom: string | null
}

export interface PricingCandidate {
  contractId: string
  contractName: string
  unitPrice: number
  uom: string | null
  contractEffectiveDate: Date | null
}

export interface PoLineRef {
  vendorItemNo: string | null
  quantity: number
  unitPrice: number
  contractId: string | null
}

export interface PoRef {
  contractId: string | null
  lines: PoLineRef[]
}

export interface PoBilledLine {
  vendorItemNo: string | null
  invoiceQuantity: number
  invoicePrice: number
}

export interface LineValidation {
  lineItemId: string
  contractId: string | null
  contractName: string | null
  contractSource: ContractSource | null
  otherContractCount: number
  contractPrice: number | null
  contractUom: string | null
  variancePercent: number | null
  varianceAmount: number | null
  severity: VarianceSeverity | null
  uomMultiple: number | null
  poQuantity: number | null
  poRemainingQuantity: number | null
  poExcessQuantity: number
  poExcessAmount: number
  flags: InvoiceLineFlag[]
  hasDiscrepancy: boolean
}

export interface ValidateInvoiceLinesInput {
  lines: ValidationLineInput[]
  pricingBySku: ReadonlyMap<string, PricingCandidate[]>
  po: PoRef | null
  earlierPoBilling: PoBilledLine[]
}

interface UnitFactor {
  mismatch: boolean
  multiple: number | null
  unitsPerInvoiceUnit: number
}

export function unitFactor(referencePrice: number | null, invoicePrice: number): UnitFactor {
  const none: UnitFactor = { mismatch: false, multiple: null, unitsPerInvoiceUnit: 1 }
  if (referencePrice === null || !(referencePrice > 0) || !(invoicePrice > 0)) return none
  const cog = computeCogSavings({
    contractPrice: referencePrice,
    unitCost: invoicePrice,
    quantity: 1,
  })
  if (!cog.uomMismatch) return none
  const multiple = Math.round(
    Math.max(referencePrice / invoicePrice, invoicePrice / referencePrice),
  )
  return {
    mismatch: true,
    multiple,
    unitsPerInvoiceUnit: invoicePrice > referencePrice ? multiple : 1 / multiple,
  }
}

export function clampVariancePercent(percent: number): number {
  const rounded = Math.round(percent * 100) / 100
  return Math.max(-MAX_STORED_VARIANCE_PERCENT, Math.min(MAX_STORED_VARIANCE_PERCENT, rounded))
}

function effectiveTime(c: PricingCandidate): number {
  return c.contractEffectiveDate ? c.contractEffectiveDate.getTime() : 0
}

export function choosePricingContract(
  candidates: readonly PricingCandidate[],
  invoicePrice: number,
  poLineContractId: string | null,
  poContractId: string | null,
): { candidate: PricingCandidate; source: ContractSource } | null {
  if (candidates.length === 0) return null
  const byPoLine = poLineContractId
    ? candidates.find((c) => c.contractId === poLineContractId)
    : undefined
  if (byPoLine) return { candidate: byPoLine, source: "po_line" }
  const byPo = poContractId ? candidates.find((c) => c.contractId === poContractId) : undefined
  if (byPo) return { candidate: byPo, source: "po" }
  if (candidates.length === 1) return { candidate: candidates[0]!, source: "only_contract" }
  const ranked = [...candidates].sort(
    (a, b) =>
      Math.abs(a.unitPrice - invoicePrice) - Math.abs(b.unitPrice - invoicePrice) ||
      a.unitPrice - b.unitPrice ||
      effectiveTime(b) - effectiveTime(a) ||
      (a.contractId < b.contractId ? -1 : a.contractId > b.contractId ? 1 : 0),
  )
  return { candidate: ranked[0]!, source: "closest_price" }
}

interface PoSkuState {
  ordered: number
  unitPrice: number
  contractId: string | null
  billed: number
}

function buildPoState(po: PoRef, earlier: readonly PoBilledLine[]): Map<string, PoSkuState> {
  const state = new Map<string, PoSkuState>()
  for (const line of po.lines) {
    const sku = normalizeSku(line.vendorItemNo)
    if (!sku) continue
    const current = state.get(sku)
    if (current) {
      current.ordered += line.quantity
      current.contractId = current.contractId ?? line.contractId
    } else {
      state.set(sku, {
        ordered: line.quantity,
        unitPrice: line.unitPrice,
        contractId: line.contractId,
        billed: 0,
      })
    }
  }
  for (const billed of earlier) {
    const sku = normalizeSku(billed.vendorItemNo)
    const entry = sku ? state.get(sku) : undefined
    if (!entry) continue
    entry.billed +=
      billed.invoiceQuantity * unitFactor(entry.unitPrice, billed.invoicePrice).unitsPerInvoiceUnit
  }
  return state
}

export function validateInvoiceLines(input: ValidateInvoiceLinesInput): LineValidation[] {
  const poState = input.po ? buildPoState(input.po, input.earlierPoBilling) : null

  return input.lines.map((line) => {
    const sku = normalizeSku(line.vendorItemNo)
    const poEntry = sku && poState ? poState.get(sku) : undefined
    const flags: InvoiceLineFlag[] = []

    const chosen = sku
      ? choosePricingContract(
          input.pricingBySku.get(sku) ?? [],
          line.invoicePrice,
          poEntry?.contractId ?? null,
          input.po?.contractId ?? null,
        )
      : null

    let contractPrice: number | null = null
    let variancePercent: number | null = null
    let varianceAmount: number | null = null
    let severity: VarianceSeverity | null = null
    let uomMultiple: number | null = null

    if (!chosen) {
      flags.push("off_contract")
    } else {
      contractPrice = chosen.candidate.unitPrice
      const factor = unitFactor(contractPrice, line.invoicePrice)
      if (factor.mismatch) {
        flags.push("uom_mismatch")
        uomMultiple = factor.multiple
        varianceAmount = 0
      } else if (contractPrice > 0) {
        variancePercent = clampVariancePercent(
          ((line.invoicePrice - contractPrice) / contractPrice) * 100,
        )
        varianceAmount = roundToCents((line.invoicePrice - contractPrice) * line.invoiceQuantity) + 0
        severity = severityFor(Math.abs(variancePercent))
        if (severity !== "acceptable") flags.push("price_variance")
      }
    }

    let poQuantity: number | null = null
    let poRemainingQuantity: number | null = null
    let poExcessQuantity = 0
    let poExcessAmount = 0
    if (poEntry) {
      const perInvoiceUnit = unitFactor(poEntry.unitPrice, line.invoicePrice).unitsPerInvoiceUnit
      const billedUnits = line.invoiceQuantity * perInvoiceUnit
      const remaining = Math.max(0, poEntry.ordered - poEntry.billed)
      poQuantity = poEntry.ordered
      poRemainingQuantity = remaining
      if (billedUnits > 0) {
        const excessUnits = Math.max(0, billedUnits - remaining)
        if (excessUnits > 1e-9) {
          const excessInvoiceUnits = excessUnits / perInvoiceUnit
          poExcessQuantity = Math.max(1, Math.round(excessInvoiceUnits))
          poExcessAmount = roundToCents(excessInvoiceUnits * line.invoicePrice)
          flags.push("quantity_over_po")
        }
      }
      poEntry.billed += billedUnits
    }

    return {
      lineItemId: line.id,
      contractId: chosen?.candidate.contractId ?? null,
      contractName: chosen?.candidate.contractName ?? null,
      contractSource: chosen?.source ?? null,
      otherContractCount: chosen ? (input.pricingBySku.get(sku)?.length ?? 1) - 1 : 0,
      contractPrice,
      contractUom: chosen?.candidate.uom ?? null,
      variancePercent,
      varianceAmount,
      severity,
      uomMultiple,
      poQuantity,
      poRemainingQuantity,
      poExcessQuantity,
      poExcessAmount,
      flags,
      hasDiscrepancy: flags.length > 0,
    }
  })
}

export interface DuplicateCandidate {
  id: string
  invoiceNumber: string
  invoiceDate: Date
  totalInvoiceCost: number
  createdAt: Date
}

export interface DuplicateFinding {
  kind: "duplicate_invoice" | "possible_duplicate"
  invoiceId: string
  invoiceNumber: string
}

export function normalizeInvoiceNumber(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "")
}

function isEarlier(a: DuplicateCandidate, b: DuplicateCandidate): boolean {
  const diff = a.createdAt.getTime() - b.createdAt.getTime()
  return diff < 0 || (diff === 0 && a.id < b.id)
}

function sameDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10)
}

export function findDuplicate(
  invoice: DuplicateCandidate,
  sameVendorInvoices: readonly DuplicateCandidate[],
): DuplicateFinding | null {
  const earlier = sameVendorInvoices
    .filter((other) => other.id !== invoice.id && isEarlier(other, invoice))
    .sort((a, b) => (isEarlier(a, b) ? -1 : 1))
  const number = normalizeInvoiceNumber(invoice.invoiceNumber)
  const exact = earlier.find((other) => normalizeInvoiceNumber(other.invoiceNumber) === number)
  if (exact) {
    return { kind: "duplicate_invoice", invoiceId: exact.id, invoiceNumber: exact.invoiceNumber }
  }
  if (!(invoice.totalInvoiceCost > 0)) return null
  const lookalike = earlier.find(
    (other) =>
      sameDay(other.invoiceDate, invoice.invoiceDate) &&
      Math.abs(other.totalInvoiceCost - invoice.totalInvoiceCost) < 0.005,
  )
  return lookalike
    ? { kind: "possible_duplicate", invoiceId: lookalike.id, invoiceNumber: lookalike.invoiceNumber }
    : null
}

export function statedTotalMismatch(
  statedTotal: number | null,
  computedTotal: number,
): number | null {
  if (statedTotal === null) return null
  const difference = roundToCents(statedTotal - computedTotal)
  return Math.abs(difference) > TOTAL_MISMATCH_TOLERANCE ? difference : null
}

export interface StoredLineForTotals {
  totalLineCost: number
  invoiceQuantity: number
  contractPrice: number | null
  varianceAmount: number | null
  poExcessAmount: number
  flags: readonly string[]
}

export interface InvoiceValidationTotals {
  lineTotal: number
  contractTotal: number | null
  priceVariance: number
  variancePercent: number
  overcharge: number
  overchargeContractBase: number
  offContractAmount: number
  overPoAmount: number
  uomLineCount: number
  problemLineCount: number
  lineFlags: InvoiceLineFlag[]
}

export function isInvoiceLineFlag(value: string): value is InvoiceLineFlag {
  return (INVOICE_LINE_FLAGS as readonly string[]).includes(value)
}

export function isInvoiceLevelFlag(value: string): value is InvoiceLevelFlag {
  return (INVOICE_LEVEL_FLAGS as readonly string[]).includes(value)
}

export function invoiceValidationTotals(
  lines: readonly StoredLineForTotals[],
): InvoiceValidationTotals {
  let lineTotal = 0
  let contractTotal = 0
  let pricedLines = 0
  let priceVariance = 0
  let comparableContractBase = 0
  let overcharge = 0
  let overchargeContractBase = 0
  let offContractAmount = 0
  let overPoAmount = 0
  let uomLineCount = 0
  let problemLineCount = 0
  const seen = new Set<InvoiceLineFlag>()

  for (const line of lines) {
    lineTotal += line.totalLineCost
    const flags = line.flags.filter(isInvoiceLineFlag)
    for (const f of flags) seen.add(f)
    if (flags.length > 0) problemLineCount++
    overPoAmount += line.poExcessAmount
    if (flags.includes("off_contract") || line.contractPrice === null) {
      offContractAmount += line.totalLineCost
      continue
    }
    pricedLines++
    if (flags.includes("uom_mismatch")) {
      uomLineCount++
      contractTotal += line.totalLineCost
      continue
    }
    const base = line.contractPrice * line.invoiceQuantity
    const variance = line.varianceAmount ?? 0
    contractTotal += base
    comparableContractBase += base
    priceVariance += variance
    if (variance > 0) {
      overcharge += variance
      overchargeContractBase += Math.abs(base)
    }
  }

  return {
    lineTotal: roundToCents(lineTotal),
    contractTotal: pricedLines > 0 ? roundToCents(contractTotal) : null,
    priceVariance: roundToCents(priceVariance),
    variancePercent:
      Math.abs(comparableContractBase) > 0
        ? (priceVariance / Math.abs(comparableContractBase)) * 100
        : 0,
    overcharge: roundToCents(overcharge),
    overchargeContractBase: roundToCents(overchargeContractBase),
    offContractAmount: roundToCents(offContractAmount),
    overPoAmount: roundToCents(overPoAmount),
    uomLineCount,
    problemLineCount,
    lineFlags: INVOICE_LINE_FLAGS.filter((f) => seen.has(f)),
  }
}
