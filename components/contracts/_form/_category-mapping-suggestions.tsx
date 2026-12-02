"use client"

import { useQuery } from "@tanstack/react-query"
import { getCategorySuggestions as getCategorySuggestionsAction } from "@/lib/actions/contracts/category-suggestions"
import { queryKeys } from "@/lib/query-keys"

export function CategoryMappingSuggestions({
  scopedCategoryIds,
  resolvedCategories,
}: {
  scopedCategoryIds: string[]
  resolvedCategories: Array<{ id: string; name: string }>
}) {
  const firstCatId = scopedCategoryIds[0]
  const categoryName =
    resolvedCategories.find((c) => c.id === firstCatId)?.name ?? null
  const { data } = useQuery({
    queryKey: queryKeys.categories.suggestions(categoryName),
    queryFn: () =>
      categoryName
        ? getCategorySuggestionsAction({ category: categoryName })
        : Promise.resolve([]),
    enabled: Boolean(categoryName),
  })
  if (!categoryName || !data || data.length === 0) return null
  return (
    <div className="rounded-md border border-dashed bg-muted/30 p-2.5 text-xs">
      <p className="font-medium text-foreground">
        Other contracts using {categoryName}:
      </p>
      <ul className="mt-1.5 space-y-0.5">
        {data.slice(0, 5).map((s) => (
          <li
            key={s.contractId}
            className="flex items-baseline justify-between gap-3"
          >
            <a
              href={`/dashboard/contracts/${s.contractId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate text-primary hover:underline"
            >
              {s.vendorName} — {s.contractName}
            </a>
            {s.templateTerm && (
              <span className="shrink-0 text-muted-foreground">
                {s.templateTerm.tiers.length} tier
                {s.templateTerm.tiers.length === 1 ? "" : "s"} ·{" "}
                {s.templateTerm.evaluationPeriod}-eval
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[10px] text-muted-foreground">
        Open in a new tab to compare configurations side-by-side.
      </p>
    </div>
  )
}
