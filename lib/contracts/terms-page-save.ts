import { isEvergreen } from "@/lib/contracts/evergreen"
import {
  createTermSchema,
  createTermSchemaWithTierCheck,
  refineCategoryScopeChosen,
  refineRebateMethod,
  type TermFormValues,
} from "@/lib/validators/contract-terms"

export interface TermsPageContractDates {
  effectiveDate: string | Date | null | undefined
}

export interface NewTermContractDates {
  effectiveDate?: string | Date | null
  expirationDate?: string | Date | null
}

const existingTermSchema = createTermSchema.superRefine((value, ctx) => {
  refineCategoryScopeChosen(value, ctx)
  refineRebateMethod(value, ctx)
})

function isoDay(value: string | Date | null | undefined): string {
  if (!value) return ""
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10)
}

function issueField(path: readonly PropertyKey[]): string {
  return path
    .map((part, i) =>
      typeof part === "number" ? `${String(path[i - 1]) === "tiers" ? "tier" : "item"} ${part + 1}` : String(part),
    )
    .filter((part) => part !== "tiers")
    .join(" ")
}

export function seedTermDates(
  terms: readonly TermFormValues[],
  contract: TermsPageContractDates | null | undefined,
): TermFormValues[] {
  const start = isoDay(contract?.effectiveDate)
  return terms.map((t) => ({ ...t, effectiveStart: t.effectiveStart || start }))
}

export function withContractTermDates(
  term: TermFormValues,
  contract: NewTermContractDates | null | undefined,
): TermFormValues {
  const expiration = contract?.expirationDate
  return {
    ...term,
    effectiveStart: term.effectiveStart || isoDay(contract?.effectiveDate),
    effectiveEnd: term.effectiveEnd || (isEvergreen(expiration) ? "" : isoDay(expiration)),
  }
}

function seededTermWindow(contract: NewTermContractDates | null | undefined): {
  start: string
  end: string
} {
  const expiration = contract?.expirationDate
  return {
    start: isoDay(contract?.effectiveDate),
    end: isEvergreen(expiration) ? "" : isoDay(expiration),
  }
}

export function reseedNewTermDates(
  terms: readonly TermFormValues[],
  previous: NewTermContractDates | null | undefined,
  next: NewTermContractDates | null | undefined,
): TermFormValues[] | null {
  const before = seededTermWindow(previous)
  const after = seededTermWindow(next)
  if (before.start === after.start && before.end === after.end) return null
  let changed = false
  const result = terms.map((term) => {
    if (term.id) return term
    if ((term.effectiveStart ?? "") !== before.start || (term.effectiveEnd ?? "") !== before.end) {
      return term
    }
    changed = true
    return { ...term, effectiveStart: after.start, effectiveEnd: after.end }
  })
  return changed ? result : null
}

export function termsOutsideContractWindow(
  terms: readonly TermFormValues[],
  contract: NewTermContractDates | null | undefined,
): string[] {
  const window = seededTermWindow(contract)
  return terms.flatMap((term, index) => {
    const start = term.effectiveStart ? term.effectiveStart.slice(0, 10) : ""
    const end = term.effectiveEnd ? term.effectiveEnd.slice(0, 10) : ""
    const startsEarly = window.start !== "" && start !== "" && start < window.start
    const endsLate = window.end !== "" && end !== "" && !isEvergreen(term.effectiveEnd) && end > window.end
    return startsEarly || endsLate ? [term.termName?.trim() || `Term ${index + 1}`] : []
  })
}

export function termsOutsideContractWindowWarning(names: readonly string[]): string | null {
  if (names.length === 0) return null
  return `${names.join(", ")} ${names.length === 1 ? "runs" : "run"} outside the contract's dates. Check the term dates if that was not intended.`
}

export function termsSaveProblem(
  terms: readonly TermFormValues[],
  contractId: string,
): string | null {
  for (const [index, term] of terms.entries()) {
    const { id, ...rest } = term
    const schema = id ? existingTermSchema : createTermSchemaWithTierCheck
    const parsed = schema.safeParse({ ...rest, contractId })
    if (parsed.success) continue
    const issue = parsed.error.issues[0]
    const label = term.termName.trim() ? `"${term.termName.trim()}"` : `Term ${index + 1}`
    const message = (issue?.message ?? "has invalid values").replace(/\.+$/, "")
    const named = issue && issue.code !== "custom" && !/required/i.test(message)
    return `${label}: ${named ? `${issueField(issue.path)}: ` : ""}${message}`
  }
  return null
}
