export function applyCategoryRemap(
  rawCategory: string | null | undefined,
  remap: Record<string, string>,
): string | null | undefined {
  if (rawCategory == null) return rawCategory
  const hit = remap[rawCategory.trim()]
  return hit !== undefined && hit !== "" ? hit : rawCategory
}
