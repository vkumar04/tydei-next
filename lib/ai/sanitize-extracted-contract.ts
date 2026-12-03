import type { ContractWarning } from "@/lib/ai/cross-field-warnings"
import {
  describeDroppedTerm,
  sanitizeExtractedTerms,
  type ExtractedTermLike,
} from "@/lib/ai/extracted-terms"

export function sanitizeExtractedContract<T extends { terms?: readonly ExtractedTermLike[] | null }>(
  extracted: T,
): { extracted: T; warnings: ContractWarning[] } {
  if (!Array.isArray(extracted.terms)) return { extracted, warnings: [] }
  const { terms, dropped } = sanitizeExtractedTerms(extracted.terms)
  if (dropped.length === 0) return { extracted, warnings: [] }
  return {
    extracted: { ...extracted, terms },
    warnings: dropped.map((d) => ({
      path: ["terms"],
      severity: "info" as const,
      message: describeDroppedTerm(d),
    })),
  }
}

export function sanitizeCachedExtraction(cached: unknown): unknown {
  if (cached === null || typeof cached !== "object" || Array.isArray(cached)) return cached
  return sanitizeExtractedContract(cached as { terms?: readonly ExtractedTermLike[] | null })
    .extracted
}
