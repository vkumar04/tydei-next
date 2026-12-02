import { canonicalizeCategoryName } from "./category-canonical"

export interface PickableCategory {
  id: string
  name: string
}

export function selectScopeableCategories(
  all: readonly PickableCategory[],
  cogCategories: readonly string[],
  selectedIds: Iterable<string>,
): PickableCategory[] {
  const cogByCanon = new Map<string, string>()
  for (const n of cogCategories) cogByCanon.set(canonicalizeCategoryName(n), n)
  const selected = new Set(selectedIds)

  const score = (c: PickableCategory, canon: string): number => {
    if (selected.has(c.id)) return 2
    if (cogByCanon.get(canon) === c.name) return 1
    return 0
  }

  const byCanon = new Map<string, PickableCategory>()
  for (const c of all) {
    const canon = canonicalizeCategoryName(c.name)
    if (!cogByCanon.has(canon) && !selected.has(c.id)) continue
    const existing = byCanon.get(canon)
    if (!existing || score(c, canon) > score(existing, canon)) {
      byCanon.set(canon, c)
    }
  }

  return [...byCanon.values()].sort((a, b) => a.name.localeCompare(b.name))
}
