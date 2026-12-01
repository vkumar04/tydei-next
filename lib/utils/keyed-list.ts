export interface Keyed<T> {
  key: string
  item: T
}

export function keyedBy<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): Keyed<T>[] {
  const seen = new Map<string, number>()
  return items.map((item) => {
    const base = keyOf(item)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return { key: count === 0 ? base : `${base}#${count}`, item }
  })
}

export function keyedStrings(items: readonly string[]): Keyed<string>[] {
  return keyedBy(items, (s) => s)
}

export function placeholderKeys(count: number, prefix = "placeholder"): string[] {
  return Array.from({ length: count }, (_, n) => `${prefix}-${n + 1}`)
}
