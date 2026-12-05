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
