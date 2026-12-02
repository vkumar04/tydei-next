export function datesOverlap(
  a1: Date,
  a2: Date | null,
  b1: Date,
  b2: Date | null,
): boolean {
  const aStart = a1.getTime()
  const aEnd = a2 === null ? Number.POSITIVE_INFINITY : a2.getTime()
  const bStart = b1.getTime()
  const bEnd = b2 === null ? Number.POSITIVE_INFINITY : b2.getTime()
  return aStart <= bEnd && bStart <= aEnd
}

export function facilitiesOverlap(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return false
  const set = new Set(a)
  for (const id of b) {
    if (set.has(id)) return true
  }
  return false
}
