import { ZodError } from "zod"
import { zodIssueMessage } from "@/lib/action-result"
import {
  createPendingContractSchema,
  type CreatePendingContractInput,
} from "@/lib/validators/pending-contracts"
import { missingCategoryScopeTerms } from "@/lib/contracts/term-scope-check"
import { pendingCapitalScheduleProblem } from "@/lib/contracts/pending-extract"
import {
  CAPITAL_ON_OTHER_TYPE_MESSAGE,
  capitalColumnConflicts,
  capitalColumnsFromItems,
  isCapitalContractType,
  sendsCapitalValues,
} from "@/lib/contracts/pending-capital-items"

type Numeric = number | { toString(): string } | null

export interface StoredPendingDraft {
  vendorId: string
  vendorName: string
  facilityId: string | null
  facilityName: string | null
  contractName: string
  contractType: string
  effectiveDate: Date | null
  expirationDate: Date | null
  totalValue: Numeric
  contractNumber: string | null
  annualValue: Numeric
  gpoAffiliation: string | null
  performancePeriod: string | null
  rebatePayPeriod: string | null
  autoRenewal: boolean
  terminationNoticeDays: number | null
  capitalCost: Numeric
  interestRate: Numeric
  termMonths: number | null
  downPayment: Numeric
  paymentCadence: string | null
  amortizationShape: string | null
  capitalLineItems: unknown
  tieInContractId: string | null
  division: string | null
  vendorDivisionId: string | null
  terms: unknown
  documents: unknown
  pricingData: unknown
  notes: string | null
}

export const DRAFT_DATES_REQUIRED_MESSAGE =
  "Add the effective and expiration dates before submitting this draft."
export const DRAFT_DATE_ORDER_MESSAGE =
  "The expiration date must be after the effective date. Fix the dates before submitting."
export const DRAFT_TERM_NAME_REQUIRED_MESSAGE =
  "Every rebate term needs a name. Name each term before submitting."

function num(value: Numeric): number | undefined {
  if (value === null) return undefined
  const n = Number(value.toString())
  return Number.isFinite(n) ? n : undefined
}

function str(value: string | null): string | undefined {
  return value === null || value === "" ? undefined : value
}

function isoDate(value: Date | null): string | undefined {
  return value ? value.toISOString().slice(0, 10) : undefined
}

function recordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (v): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v),
  )
}

export function pendingDraftAsSubmission(row: StoredPendingDraft): Record<string, unknown> {
  const capitalItems = recordArray(row.capitalLineItems)
  return {
    vendorId: row.vendorId,
    vendorName: row.vendorName,
    facilityId: str(row.facilityId),
    facilityName: str(row.facilityName),
    contractName: row.contractName,
    contractType: row.contractType,
    effectiveDate: isoDate(row.effectiveDate),
    expirationDate: isoDate(row.expirationDate),
    totalValue: num(row.totalValue),
    contractNumber: str(row.contractNumber),
    annualValue: num(row.annualValue),
    gpoAffiliation: str(row.gpoAffiliation),
    performancePeriod: str(row.performancePeriod),
    rebatePayPeriod: str(row.rebatePayPeriod),
    autoRenewal: row.autoRenewal,
    terminationNoticeDays: row.terminationNoticeDays ?? undefined,
    capitalCost: num(row.capitalCost),
    interestRate: num(row.interestRate),
    termMonths: row.termMonths ?? undefined,
    downPayment: num(row.downPayment),
    paymentCadence: str(row.paymentCadence),
    amortizationShape: str(row.amortizationShape),
    capitalLineItems: capitalItems.length > 0 ? capitalItems : undefined,
    tieInContractId: str(row.tieInContractId),
    division: str(row.division),
    vendorDivisionId: row.vendorDivisionId,
    terms: recordArray(row.terms),
    documents: recordArray(row.documents),
    pricingData: row.pricingData ?? undefined,
    notes: str(row.notes),
  }
}

export function pendingDraftSubmitProblem(row: StoredPendingDraft): string | null {
  if (!row.effectiveDate || !row.expirationDate) return DRAFT_DATES_REQUIRED_MESSAGE
  if (row.expirationDate.getTime() < row.effectiveDate.getTime()) return DRAFT_DATE_ORDER_MESSAGE

  const terms = recordArray(row.terms)
  if (terms.some((t) => typeof t.termName !== "string" || t.termName.trim() === "")) {
    return DRAFT_TERM_NAME_REQUIRED_MESSAGE
  }
  const tierless = terms.find((t) => !Array.isArray(t.tiers) || t.tiers.length === 0)
  if (tierless) {
    return `"${String(tierless.termName)}" has no tiers. Add at least one tier before submitting.`
  }

  let parsed: CreatePendingContractInput
  try {
    parsed = createPendingContractSchema.parse(pendingDraftAsSubmission(row))
  } catch (err) {
    if (err instanceof ZodError) return `Contract data was invalid — ${zodIssueMessage(err)}`
    throw err
  }

  const missingScope = missingCategoryScopeTerms(parsed.terms ?? [])
  if (missingScope.length > 0) {
    return `Choose a category for ${missingScope.map((n) => `"${n}"`).join(", ")}, or set the Product Scope to All Products, before submitting.`
  }

  if (!isCapitalContractType(parsed.contractType) && sendsCapitalValues(parsed)) {
    return CAPITAL_ON_OTHER_TYPE_MESSAGE
  }

  const scheduleProblem = pendingCapitalScheduleProblem(parsed)
  if (scheduleProblem) {
    return `The per-period capital amounts were not accepted: ${scheduleProblem}`
  }

  const itemColumns = capitalColumnsFromItems(parsed.capitalLineItems ?? [])
  if (itemColumns) {
    const conflicts = capitalColumnConflicts(itemColumns, parsed)
    if (conflicts.length > 0) {
      return `${conflicts.join(", ")} ${conflicts.length === 1 ? "does" : "do"} not match this draft's capital items. Open the draft, check the capital items and save it again before submitting.`
    }
  }
  return null
}
