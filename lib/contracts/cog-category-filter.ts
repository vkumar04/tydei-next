import { canonicalizeCategoryName } from "./category-canonical"

export interface CategoryScopedTermLike {
  categories?: string[] | null | undefined
  appliesTo?: string | null | undefined
  productScope?: string | null | undefined
}

export function buildCategoryWhereClause(
  term: CategoryScopedTermLike,
  cogCategoryUniverse?: readonly string[],
): { category?: { in: string[] } } {
  const scope = term.appliesTo ?? term.productScope ?? null
  const categories = term.categories ?? []
  if (scope !== "specific_category") return {}
  if (categories.length === 0) return {}
  const unique = Array.from(new Set(categories))
  const inList = cogCategoryUniverse
    ? expandCategoriesToCogVariants(unique, cogCategoryUniverse)
    : unique
  return { category: { in: inList } }
}

export function buildUnionCategoryWhereClause(
  terms: readonly CategoryScopedTermLike[],
  cogCategoryUniverse?: readonly string[],
): { category?: { in: string[] } } {
  if (terms.length === 0) return {}
  const union = new Set<string>()
  for (const t of terms) {
    const scope = t.appliesTo ?? t.productScope ?? null
    if (scope !== "specific_category") return {}
    const cats = t.categories ?? []
    if (cats.length === 0) return {}
    for (const c of cats) union.add(c)
  }
  if (union.size === 0) return {}
  const selected = Array.from(union)
  const inList = cogCategoryUniverse
    ? expandCategoriesToCogVariants(selected, cogCategoryUniverse)
    : selected
  return { category: { in: inList } }
}

export function expandCategoriesToCogVariants(
  selected: readonly string[],
  cogCategoryUniverse: readonly string[],
): string[] {
  const wanted = new Set(
    selected.map(canonicalizeCategoryName).filter((k) => k.length > 0),
  )
  const out = new Set<string>(selected)
  for (const c of cogCategoryUniverse) {
    if (c && wanted.has(canonicalizeCategoryName(c))) out.add(c)
  }
  return Array.from(out)
}

export function thresholdTermCategoryNames(
  term: Pick<CategoryScopedTermLike, "appliesTo" | "categories">,
  contractCategoryName: string | null | undefined,
): string[] {
  if (term.appliesTo === "specific_category" && term.categories && term.categories.length > 0) {
    return Array.from(new Set(term.categories))
  }
  return contractCategoryName ? [contractCategoryName] : []
}

export function categoryNamesWhereClause(
  names: readonly string[],
  cogCategoryUniverse: readonly string[],
): { category?: { in: string[] } } {
  if (names.length === 0) return {}
  return { category: { in: expandCategoriesToCogVariants(names, cogCategoryUniverse) } }
}
