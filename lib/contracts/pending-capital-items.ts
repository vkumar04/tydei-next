import type { UpdatePendingContractInput } from "@/lib/validators/pending-contracts"
import { normalizeCadence } from "@/lib/contracts/capital-line-items"

type PendingCapitalItems = NonNullable<UpdatePendingContractInput["capitalLineItems"]>

export type PendingCapitalItem = PendingCapitalItems[number]

export type PendingCapitalCadence = PendingCapitalItem["paymentCadence"]

export const DEFAULT_PENDING_CAPITAL_TERM_MONTHS = 60

function asItems(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (r): r is Record<string, unknown> => r !== null && typeof r === "object" && !Array.isArray(r),
  )
}

export function storedCapitalItemsHaveCustomRows(raw: unknown): boolean {
  return asItems(raw).some((r) => Array.isArray(r.customRows) && r.customRows.length > 0)
}

export function readStoredCapitalItems(
  raw: unknown,
  fallbackDescription: string,
): PendingCapitalItem[] {
  return asItems(raw).map((r) => {
    const customRows = Array.isArray(r.customRows)
      ? r.customRows.map((row) => {
          const record =
            row !== null && typeof row === "object" && !Array.isArray(row)
              ? (row as Record<string, unknown>)
              : {}
          return {
            periodNumber: Number(record.periodNumber),
            amortizationDue: Number(record.amortizationDue),
          }
        })
      : []
    return {
      description:
        typeof r.description === "string" && r.description.trim().length > 0
          ? r.description
          : fallbackDescription,
      itemNumber: typeof r.itemNumber === "string" ? r.itemNumber : null,
      serialNumber: typeof r.serialNumber === "string" ? r.serialNumber : null,
      contractTotal: Number(r.contractTotal ?? 0),
      initialSales: Number(r.initialSales ?? 0),
      interestRate: Number(r.interestRate ?? 0),
      termMonths: Number(r.termMonths ?? DEFAULT_PENDING_CAPITAL_TERM_MONTHS),
      paymentType: r.paymentType === "variable" ? ("variable" as const) : ("fixed" as const),
      paymentCadence: normalizeCadence(
        typeof r.paymentCadence === "string" ? r.paymentCadence : null,
      ),
      ...(customRows.length > 0 ? { customRows } : {}),
    }
  })
}

export function withoutCustomRows(raw: unknown): PendingCapitalItems {
  return readStoredCapitalItems(raw, "Capital equipment").map((item) => ({
    description: item.description,
    itemNumber: item.itemNumber,
    serialNumber: item.serialNumber,
    contractTotal: item.contractTotal,
    initialSales: item.initialSales,
    interestRate: item.interestRate,
    termMonths: item.termMonths,
    paymentType: "fixed" as const,
    paymentCadence: item.paymentCadence,
  }))
}

export interface PendingCapitalColumns {
  capitalCost: number
  downPayment: number
  interestRate: number | null
  termMonths: number | null
  paymentCadence: PendingCapitalCadence | null
}

export function isCapitalContractType(contractType: string | null | undefined): boolean {
  return contractType === "capital" || contractType === "tie_in"
}

export const CAPITAL_ON_OTHER_TYPE_MESSAGE =
  "Capital items and capital values can only be saved on a Capital or Tie-In contract. Change the contract type, or remove the capital items and values."

export function sendsCapitalValues(data: {
  capitalLineItems?: readonly unknown[]
  capitalCost?: number
  downPayment?: number
  interestRate?: number
  termMonths?: number
  paymentCadence?: string
  amortizationShape?: string
}): boolean {
  return (
    (data.capitalLineItems?.length ?? 0) > 0 ||
    data.capitalCost !== undefined ||
    data.downPayment !== undefined ||
    data.interestRate !== undefined ||
    data.termMonths !== undefined ||
    data.paymentCadence !== undefined ||
    data.amortizationShape !== undefined
  )
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100
}

export function capitalColumnsFromItems(
  items: ReadonlyArray<
    Pick<
      PendingCapitalItem,
      "contractTotal" | "initialSales" | "interestRate" | "termMonths" | "paymentCadence"
    >
  >,
): PendingCapitalColumns | null {
  const first = items[0]
  if (!first) return null
  const firstRate = first.interestRate ?? 0
  const firstTerm = first.termMonths ?? DEFAULT_PENDING_CAPITAL_TERM_MONTHS
  return {
    capitalCost: roundCents(items.reduce((s, i) => s + i.contractTotal, 0)),
    downPayment: roundCents(items.reduce((s, i) => s + i.initialSales, 0)),
    interestRate: items.every((i) => (i.interestRate ?? 0) === firstRate) ? firstRate : null,
    termMonths: items.every(
      (i) => (i.termMonths ?? DEFAULT_PENDING_CAPITAL_TERM_MONTHS) === firstTerm,
    )
      ? firstTerm
      : null,
    paymentCadence: items.every((i) => i.paymentCadence === first.paymentCadence)
      ? first.paymentCadence
      : null,
  }
}

export function capitalColumnConflicts(
  columns: PendingCapitalColumns,
  sent: {
    capitalCost?: number
    downPayment?: number
    interestRate?: number
    termMonths?: number
    paymentCadence?: string
  },
): string[] {
  const conflicts: string[] = []
  if (sent.capitalCost !== undefined && Math.abs(sent.capitalCost - columns.capitalCost) > 0.005) {
    conflicts.push("Capital Cost")
  }
  if (
    sent.interestRate !== undefined &&
    (columns.interestRate === null || Math.abs(sent.interestRate - columns.interestRate) > 0.00005)
  ) {
    conflicts.push("Interest Rate")
  }
  if (sent.termMonths !== undefined && sent.termMonths !== columns.termMonths) {
    conflicts.push("Term")
  }
  if (sent.downPayment !== undefined && Math.abs(sent.downPayment - columns.downPayment) > 0.005) {
    conflicts.push("Down Payment")
  }
  if (sent.paymentCadence !== undefined && sent.paymentCadence !== columns.paymentCadence) {
    conflicts.push("Payment Cadence")
  }
  return conflicts
}

export interface PendingCapitalItemDraft {
  key: string
  description: string
  contractTotal: string
  initialSales: string
  interestRatePercent: string
  termMonths: string
  paymentCadence: PendingCapitalCadence
}

function numberText(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toFixed(6))) : ""
}

export function capitalItemDraftsFromStored(
  raw: unknown,
  fallbackDescription: string,
): PendingCapitalItemDraft[] {
  return readStoredCapitalItems(raw, fallbackDescription).map((item, index) => ({
    key: `capital-item-${index}`,
    description: item.description,
    contractTotal: numberText(item.contractTotal),
    initialSales: numberText(item.initialSales),
    interestRatePercent: numberText((item.interestRate ?? 0) * 100),
    termMonths: numberText(item.termMonths ?? DEFAULT_PENDING_CAPITAL_TERM_MONTHS),
    paymentCadence: item.paymentCadence,
  }))
}

export function capitalItemDraftsProblem(
  drafts: readonly PendingCapitalItemDraft[],
): string | null {
  for (const draft of drafts) {
    const label = drafts.length > 1 ? `${draft.description}: ` : ""
    const total = draft.contractTotal.trim() === "" ? Number.NaN : Number(draft.contractTotal)
    if (!Number.isFinite(total) || total < 0) {
      return `${label}Capital Cost needs an amount of zero or more.`
    }
    const down = draft.initialSales.trim() === "" ? 0 : Number(draft.initialSales)
    if (!Number.isFinite(down) || down < 0) {
      return `${label}Down Payment needs an amount of zero or more.`
    }
    const rate = draft.interestRatePercent.trim() === "" ? 0 : Number(draft.interestRatePercent)
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      return `${label}Interest Rate must be between 0 and 100 percent.`
    }
    const term = draft.termMonths.trim() === "" ? Number.NaN : Number(draft.termMonths)
    if (!Number.isInteger(term) || term < 0) {
      return `${label}Term needs a whole number of months.`
    }
  }
  return null
}

function sameDraft(a: PendingCapitalItemDraft, b: PendingCapitalItemDraft): boolean {
  return (
    a.contractTotal === b.contractTotal &&
    a.initialSales === b.initialSales &&
    a.interestRatePercent === b.interestRatePercent &&
    a.termMonths === b.termMonths &&
    a.paymentCadence === b.paymentCadence
  )
}

export function applyCapitalItemDrafts(
  raw: unknown,
  fallbackDescription: string,
  drafts: readonly PendingCapitalItemDraft[],
): { items: PendingCapitalItems; changed: boolean } {
  const stored = readStoredCapitalItems(raw, fallbackDescription)
  const pristine = capitalItemDraftsFromStored(raw, fallbackDescription)
  let changed = false
  const items = stored.map((item, index) => {
    const draft = drafts[index]
    const original = pristine[index]
    if (!draft || !original || sameDraft(draft, original)) return item
    changed = true
    return {
      ...item,
      contractTotal: Number(draft.contractTotal),
      initialSales: draft.initialSales.trim() === "" ? 0 : Number(draft.initialSales),
      interestRate:
        draft.interestRatePercent.trim() === ""
          ? 0
          : Number((Number(draft.interestRatePercent) / 100).toFixed(8)),
      termMonths: Number(draft.termMonths),
      paymentCadence: draft.paymentCadence,
    }
  })
  return { items, changed }
}
