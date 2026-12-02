export function normalizeScopedItemNumbers(
  raw: ReadonlyArray<string> | null | undefined,
): string[] {
  if (!raw) return []
  return Array.from(
    new Set(
      raw
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length > 0),
    ),
  )
}
