type Reducer<T> = (input: T) => number

export interface Invariant<T> {
  name: string
  reducers: Record<string, Reducer<T>>
}

export function registerInvariant<T>(def: Invariant<T>): Invariant<T> {
  if (Object.keys(def.reducers).length < 2) {
    throw new Error(
      `Invariant "${def.name}" needs at least 2 reducers — the whole point is comparing surfaces. Got ${Object.keys(def.reducers).length}.`,
    )
  }
  return def
}

export interface InvariantViolation {
  name: string
  reducerName: string
  got: number
  expected: number
  delta: number
}

export function checkInvariant<T>(
  invariant: Invariant<T>,
  input: T,
  tolerance = 0.01,
): InvariantViolation[] {
  const keys = Object.keys(invariant.reducers)
  const canonicalKey = keys.includes("canonical") ? "canonical" : keys[0]!
  const canonicalFn = invariant.reducers[canonicalKey]!
  const expected = canonicalFn(input)

  const violations: InvariantViolation[] = []
  for (const [name, fn] of Object.entries(invariant.reducers)) {
    if (name === canonicalKey) continue
    const got = fn(input)
    const delta = Math.abs(got - expected)
    if (delta > tolerance) {
      violations.push({
        name: invariant.name,
        reducerName: name,
        got,
        expected,
        delta,
      })
    }
  }
  return violations
}

export function assertInvariantHolds<T>(
  invariant: Invariant<T>,
  input: T,
  tolerance = 0.01,
): void {
  const violations = checkInvariant(invariant, input, tolerance)
  if (violations.length === 0) return
  const lines = [
    `Invariant "${invariant.name}" violated by ${violations.length} reducer(s):`,
    ...violations.map(
      (v) =>
        `  • ${v.reducerName}: got ${v.got}, expected ${v.expected} (delta ${v.delta.toFixed(4)})`,
    ),
  ]
  throw new Error(lines.join("\n"))
}
