import {
  createTermSchemaWithTierCheck,
  type TermFormValues,
} from "@/lib/validators/contract-terms"

export interface TermsPageContractDates {
  effectiveDate: string | Date | null | undefined
  expirationDate: string | Date | null | undefined
}

function isoDay(value: string | Date | null | undefined): string {
  if (!value) return ""
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10)
}

export function seedTermDates(
  terms: readonly TermFormValues[],
  contract: TermsPageContractDates | null | undefined,
): TermFormValues[] {
  const start = isoDay(contract?.effectiveDate)
  const end = isoDay(contract?.expirationDate)
  return terms.map((t) => ({
    ...t,
    effectiveStart: t.effectiveStart || start,
    effectiveEnd: t.effectiveEnd || end,
  }))
}

export function termsSaveProblem(
  terms: readonly TermFormValues[],
  contractId: string,
): string | null {
  for (const [index, term] of terms.entries()) {
    const { id: _id, ...rest } = term
    void _id
    const parsed = createTermSchemaWithTierCheck.safeParse({ ...rest, contractId })
    if (parsed.success) continue
    const label = term.termName.trim() ? `"${term.termName.trim()}"` : `Term ${index + 1}`
    const message = parsed.error.issues[0]?.message ?? "has invalid values"
    return `${label}: ${message}`
  }
  return null
}
