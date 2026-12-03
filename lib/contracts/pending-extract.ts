import type { Prisma } from "@/lib/generated/prisma/client"
import { normalizeScopedItemNumbers } from "@/lib/contracts/normalize-scoped-item-numbers"
import { isPercentRebateType } from "@/lib/contracts/rebate-value-normalize"
import { normalizeCadence } from "@/lib/contracts/capital-line-items"
import {
  DEFAULT_PENDING_CAPITAL_TERM_MONTHS,
  readStoredCapitalItems,
} from "@/lib/contracts/pending-capital-items"
import {
  extractedTermScope,
  isPlaceholderTermName,
  mapExtractedTermType,
} from "@/lib/ai/extracted-terms"
import {
  capitalItemsScheduleProblem,
  customScheduleProblem,
  normalizeCustomScheduleRows,
  type CustomScheduleRow,
} from "@/lib/contracts/custom-capital-schedule"

export function extractPendingCustomSchedule(
  capitalLineItems: Prisma.JsonValue | null | undefined,
): CustomScheduleRow[] {
  if (!Array.isArray(capitalLineItems) || capitalLineItems.length !== 1) return []
  const item = capitalLineItems[0]
  if (item === null || typeof item !== "object" || Array.isArray(item)) return []
  const raw = (item as Record<string, unknown>).customRows
  if (!Array.isArray(raw)) return []
  const rows: CustomScheduleRow[] = []
  for (const r of raw) {
    if (r === null || typeof r !== "object" || Array.isArray(r)) continue
    const periodNumber = Number((r as Record<string, unknown>).periodNumber)
    const amortizationDue = Number((r as Record<string, unknown>).amortizationDue)
    if (!Number.isFinite(periodNumber) || !Number.isFinite(amortizationDue)) continue
    rows.push({ periodNumber, amortizationDue })
  }
  const normalized = normalizeCustomScheduleRows(rows)
  return customScheduleProblem(normalized) === null ? normalized : []
}

export const STORED_SCHEDULE_PROBLEM_PREFIX =
  "The per-period capital amounts stored on this submission cannot be used:"

export const STORED_SCHEDULE_REMEDY =
  "The amounts cannot be edited here. Keep Amortization on Symmetrical, or withdraw this submission and resubmit it with corrected amounts."

export const EDITED_SCHEDULE_REMEDY =
  "The per-period amounts cannot be edited here. Restore the capital values, set Amortization to Symmetrical, or withdraw this submission and resubmit it with corrected amounts."

export function pendingCapitalScheduleProblem(pending: {
  capitalLineItems?: unknown
  amortizationShape?: string | null
}): string | null {
  if (pending.amortizationShape === "symmetrical") return null
  const raw = pending.capitalLineItems
  if (!Array.isArray(raw) || raw.length !== 1) return null
  const item = raw[0]
  if (item === null || typeof item !== "object" || Array.isArray(item)) return null
  const record = item as Record<string, unknown>
  if (!Array.isArray(record.customRows) || record.customRows.length === 0) return null
  const customRows: CustomScheduleRow[] = record.customRows.map((r) => {
    const row =
      r !== null && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>) : {}
    return {
      periodNumber: Number(row.periodNumber),
      amortizationDue: Number(row.amortizationDue),
    }
  })
  return capitalItemsScheduleProblem([
    {
      contractTotal: Number(record.contractTotal ?? 0),
      initialSales: Number(record.initialSales ?? 0),
      interestRate: Number(record.interestRate ?? 0),
      paymentCadence: normalizeCadence(
        typeof record.paymentCadence === "string" ? record.paymentCadence : null,
      ),
      paymentType: "variable",
      customRows,
    },
  ])
}

type PendingPricingItem = {
  vendorItemNo?: unknown
  description?: unknown
  category?: unknown
  unitPrice?: unknown
  listPrice?: unknown
  uom?: unknown
}

export function coerceNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v
  if (typeof v === "string") {
    const n = Number(v.replace(/[$,]/g, ""))
    return Number.isFinite(n) ? n : null
  }
  return null
}

export function coerceString(v: unknown): string | null {
  if (typeof v === "string" && v.trim().length > 0) return v.trim()
  return null
}

export function extractPendingPricingItems(
  pricingData: unknown,
): Array<{
  vendorItemNo: string
  description: string | null
  category: string | null
  unitPrice: number
  listPrice: number | null
  uom: string
}> {
  let inputArray: unknown[]
  if (Array.isArray(pricingData)) {
    inputArray = pricingData
  } else if (
    pricingData !== null &&
    typeof pricingData === "object" &&
    Array.isArray((pricingData as { items?: unknown }).items)
  ) {
    inputArray = (pricingData as { items: unknown[] }).items
  } else {
    return []
  }
  const rows: Array<{
    vendorItemNo: string
    description: string | null
    category: string | null
    unitPrice: number
    listPrice: number | null
    uom: string
  }> = []
  const indexByVendorItemNo = new Map<string, number>()
  for (const raw of inputArray) {
    if (raw === null || typeof raw !== "object") continue
    const r = raw as PendingPricingItem
    const vendorItemNo = coerceString(r.vendorItemNo)
    const unitPrice = coerceNumber(r.unitPrice)
    if (!vendorItemNo || unitPrice === null) continue
    const normalized = vendorItemNo.trim().toUpperCase()
    const row = {
      vendorItemNo: vendorItemNo.trim(),
      description: coerceString(r.description),
      category: coerceString(r.category),
      unitPrice,
      listPrice: coerceNumber(r.listPrice),
      uom: coerceString(r.uom) ?? "EA",
    }
    const existingIdx = indexByVendorItemNo.get(normalized)
    if (existingIdx !== undefined) {
      rows[existingIdx] = row
    } else {
      indexByVendorItemNo.set(normalized, rows.length)
      rows.push(row)
    }
  }
  return rows
}

type PendingCapitalSource = {
  contractName: string
  capitalLineItems?: Prisma.JsonValue | null
  capitalCost: Prisma.Decimal | number | string | null
  downPayment: Prisma.Decimal | number | string | null
  interestRate: Prisma.Decimal | number | string | null
  termMonths: number | null
  paymentCadence: string | null
  amortizationShape: string | null
}

export function pendingHasStoredCapitalItems(pending: {
  capitalLineItems?: unknown
}): boolean {
  return Array.isArray(pending.capitalLineItems) && pending.capitalLineItems.length > 0
}

type ApprovalCapitalLine = {
  description: string
  itemNumber?: string | null
  serialNumber?: string | null
  contractTotal: number
  initialSales: number
  interestRate: number
  termMonths: number
  paymentType: "fixed" | "variable"
  paymentCadence: "monthly" | "quarterly" | "semi_annual" | "annual"
}

function approvalCapitalBase(pending: PendingCapitalSource): Omit<ApprovalCapitalLine, "paymentType">[] {
  if (pendingHasStoredCapitalItems(pending)) {
    return readStoredCapitalItems(pending.capitalLineItems, pending.contractName).map((item) => ({
      description: item.description,
      itemNumber: item.itemNumber ?? null,
      serialNumber: item.serialNumber ?? null,
      contractTotal: item.contractTotal,
      initialSales: item.initialSales,
      interestRate: item.interestRate ?? 0,
      termMonths: item.termMonths ?? DEFAULT_PENDING_CAPITAL_TERM_MONTHS,
      paymentCadence: item.paymentCadence,
    }))
  }
  if (pending.capitalCost == null) return []
  return [
    {
      description: pending.contractName,
      contractTotal: Number(pending.capitalCost),
      initialSales: Number(pending.downPayment ?? 0),
      interestRate: Number(pending.interestRate ?? 0),
      termMonths: pending.termMonths ?? DEFAULT_PENDING_CAPITAL_TERM_MONTHS,
      paymentCadence: normalizeCadence(pending.paymentCadence),
    },
  ]
}

export function pendingApprovalCustomRows(pending: PendingCapitalSource): CustomScheduleRow[] {
  if (pending.amortizationShape === "symmetrical") return []
  const first = approvalCapitalBase(pending)[0]
  if (!first) return []
  if (!(first.contractTotal - first.initialSales > 0)) return []
  return extractPendingCustomSchedule(pending.capitalLineItems)
}

export function buildCapitalLineItemsFromPending(
  pending: PendingCapitalSource,
): ApprovalCapitalLine[] {
  const paymentType = pendingApprovalCustomRows(pending).length > 0 ? "variable" : "fixed"
  return approvalCapitalBase(pending).map((item) => ({ ...item, paymentType }))
}

export interface PendingApprovalCapitalItem {
  key: string
  description: string
  itemNumber: string | null
  contractTotal: number
  initialSales: number
  financed: number
  interestRate: number
  termMonths: number
  paymentCadence: "monthly" | "quarterly" | "semi_annual" | "annual"
}

export interface PendingApprovalCapital {
  source: "items" | "columns" | "none"
  items: PendingApprovalCapitalItem[]
  contractTotal: number
  initialSales: number
  financed: number
  amortization: "symmetrical" | "custom"
}

export function pendingApprovalCapital(pending: PendingCapitalSource): PendingApprovalCapital {
  const items = buildCapitalLineItemsFromPending(pending).map((item, index) => ({
    key: `capital-item-${index}`,
    description: item.description,
    itemNumber: item.itemNumber ?? null,
    contractTotal: item.contractTotal,
    initialSales: item.initialSales,
    financed: Math.max(0, item.contractTotal - item.initialSales),
    interestRate: item.interestRate,
    termMonths: item.termMonths,
    paymentCadence: normalizeCadence(item.paymentCadence),
  }))
  return {
    source:
      items.length === 0 ? "none" : pendingHasStoredCapitalItems(pending) ? "items" : "columns",
    items,
    contractTotal: items.reduce((s, i) => s + i.contractTotal, 0),
    initialSales: items.reduce((s, i) => s + i.initialSales, 0),
    financed: items.reduce((s, i) => s + i.financed, 0),
    amortization: pendingApprovalCustomRows(pending).length > 0 ? "custom" : "symmetrical",
  }
}

export function pendingTermsWithUnknownType(
  termsJson: unknown,
): { termName: string; termType: string }[] {
  if (!Array.isArray(termsJson)) return []
  const out: { termName: string; termType: string }[] = []
  for (const raw of termsJson) {
    if (!raw || typeof raw !== "object") continue
    const t = raw as Record<string, unknown>
    const termName = coerceString(t.termName)
    if (!termName || isPlaceholderTermName(termName)) continue
    const termType = coerceString(t.termType)
    if (mapExtractedTermType(termType) === null) {
      out.push({ termName, termType: termType ?? "none" })
    }
  }
  return out
}

export function extractPendingTerms(termsJson: unknown, contractEffectiveDate?: Date | null): Array<{
  termName: string
  termType: string
  baselineType: string
  evaluationPeriod: string
  paymentTiming: string
  appliesTo: string
  rebateMethod: string
  effectiveStart: Date
  effectiveEnd: Date
  spendBaseline: number | null
  growthBaselinePercent: number | null
  volumeBaseline: number | null
  desiredMarketShare: number | null
  volumeType: string | null
  scopedCategoryIds: string[]
  scopedItemNumbers: string[]
  cptCodes: string[]
  tiers: Array<{
    tierNumber: number
    tierName: string | null
    spendMin: number
    spendMax: number | null
    volumeMin: number | null
    volumeMax: number | null
    marketShareMin: number | null
    marketShareMax: number | null
    rebateValue: number
    rebateType: string
  }>
}> {
  if (!Array.isArray(termsJson)) return []
  const EVERGREEN = new Date(Date.UTC(9999, 11, 31))
  const EPOCH = contractEffectiveDate ?? new Date(Date.UTC(1970, 0, 1))
  const out: ReturnType<typeof extractPendingTerms> = []
  const defaultRebateMethodForTermType = (tt: string): string => {
    switch (tt) {
      case "volume_rebate":
        return "marginal"
      default:
        return "cumulative"
    }
  }
  const isVolumeColumnTermType = (tt: string): boolean =>
    tt === "volume_rebate" ||
    tt === "rebate_per_use" ||
    tt === "capitated_pricing_rebate" ||
    tt === "po_rebate" ||
    tt === "payment_rebate"
  const isMarketShareColumnTermType = (tt: string): boolean =>
    tt === "compliance_rebate" || tt === "market_share"

  for (const raw of termsJson) {
    if (!raw || typeof raw !== "object") continue
    const t = raw as Record<string, unknown>
    const termName = coerceString(t.termName)
    if (!termName || isPlaceholderTermName(termName)) continue
    const termType = mapExtractedTermType(coerceString(t.termType))
    if (termType === null) continue
    const tiersRaw = Array.isArray(t.tiers) ? t.tiers : []
    const tiers = tiersRaw
      .map((rawTier, idx) => {
        if (!rawTier || typeof rawTier !== "object") return null
        const tier = rawTier as Record<string, unknown>
        const rawSpendMin = coerceNumber(tier.spendMin)
        const rawSpendMax =
          tier.spendMax === null || tier.spendMax === undefined
            ? null
            : coerceNumber(tier.spendMax)
        const rawVolumeMin =
          tier.volumeMin === null || tier.volumeMin === undefined
            ? null
            : coerceNumber(tier.volumeMin)
        const rawVolumeMax =
          tier.volumeMax === null || tier.volumeMax === undefined
            ? null
            : coerceNumber(tier.volumeMax)
        const rawMarketShareMin =
          tier.marketShareMin === null || tier.marketShareMin === undefined
            ? null
            : coerceNumber(tier.marketShareMin)
        const rawMarketShareMax =
          tier.marketShareMax === null || tier.marketShareMax === undefined
            ? null
            : coerceNumber(tier.marketShareMax)
        const rebateType = coerceString(tier.rebateType) ?? "percent_of_spend"
        let rebateValue = coerceNumber(tier.rebateValue) ?? 0
        if (isPercentRebateType(rebateType) && rebateValue > 1) {
          rebateValue = rebateValue / 100
          if (rebateValue > 1) {
            console.warn(
              `[extractPendingTerms] tier rebateValue ${rebateValue * 100} still >100% after percent-point normalization — check the submission payload`,
            )
          }
        }

        let spendMin = rawSpendMin ?? 0
        let spendMax = rawSpendMax
        if (
          isVolumeColumnTermType(termType) &&
          rawVolumeMin !== null &&
          rawVolumeMin !== undefined
        ) {
          spendMin = rawVolumeMin
          if (rawVolumeMax !== null && rawVolumeMax !== undefined) {
            spendMax = rawVolumeMax
          }
        } else if (
          isMarketShareColumnTermType(termType) &&
          rawMarketShareMin !== null &&
          rawMarketShareMin !== undefined
        ) {
          spendMin = rawMarketShareMin
          if (
            rawMarketShareMax !== null &&
            rawMarketShareMax !== undefined
          ) {
            spendMax = rawMarketShareMax
          }
        }

        return {
          tierNumber:
            typeof tier.tierNumber === "number" ? tier.tierNumber : idx + 1,
          tierName: coerceString(tier.tierName),
          spendMin,
          spendMax,
          volumeMin: rawVolumeMin,
          volumeMax: rawVolumeMax,
          marketShareMin: rawMarketShareMin,
          marketShareMax: rawMarketShareMax,
          rebateValue,
          rebateType,
        }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    const cptCodes = Array.isArray(t.cptCodes)
      ? (t.cptCodes
          .map((c) => coerceString(c))
          .filter((c): c is string => c !== null) as string[])
      : []
    const scopedCategoryIds = Array.isArray(t.scopedCategoryIds)
      ? (t.scopedCategoryIds
          .map((c) => coerceString(c))
          .filter((c): c is string => c !== null) as string[])
      : []
    const scopedItemNumbers = normalizeScopedItemNumbers(
      Array.isArray(t.scopedItemNumbers)
        ? (t.scopedItemNumbers
            .map((c) => coerceString(c))
            .filter((c): c is string => c !== null) as string[])
        : [],
    )
    out.push({
      termName,
      termType,
      baselineType: coerceString(t.baselineType) ?? "spend_based",
      evaluationPeriod: coerceString(t.evaluationPeriod) ?? "annual",
      paymentTiming: coerceString(t.paymentTiming) ?? "quarterly",
      appliesTo: extractedTermScope(coerceString(t.appliesTo)).appliesTo,
      rebateMethod:
        coerceString(t.rebateMethod) ?? defaultRebateMethodForTermType(termType),
      effectiveStart: parseDateOr(t.effectiveStart, EPOCH),
      effectiveEnd: parseDateOr(t.effectiveEnd, EVERGREEN),
      spendBaseline: coerceNumber(t.spendBaseline),
      growthBaselinePercent: coerceNumber(t.growthBaselinePercent),
      volumeBaseline: coerceNumber(t.volumeBaseline),
      desiredMarketShare: coerceNumber(t.desiredMarketShare),
      volumeType: coerceString(t.volumeType),
      scopedCategoryIds,
      scopedItemNumbers,
      cptCodes,
      tiers,
    })
  }
  return out
}

export function parseDateOr(value: unknown, fallback: Date): Date {
  if (value instanceof Date) return value
  if (typeof value === "string" && value.length > 0) {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) return d
  }
  return fallback
}
