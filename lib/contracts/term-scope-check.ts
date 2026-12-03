export interface ScopeCheckedTerm {
  termName: string
  termType?: string | null
  appliesTo?: string | null
  scopedCategoryIds?: string[] | null
  scopedCategoryId?: string | null
}

export function missingCategoryScopeTerms(terms: readonly ScopeCheckedTerm[]): string[] {
  return terms
    .filter(
      (t) =>
        t.appliesTo === "specific_category" &&
        t.termType !== "carve_out" &&
        t.termType !== "market_share" &&
        t.termType !== "market_share_price_reduction" &&
        (t.scopedCategoryIds ?? []).length === 0 &&
        !t.scopedCategoryId,
    )
    .map((t) => t.termName)
}
