export interface UploadFieldSpec {
  key: string
  label: string
  aliases: string[]
  required?: boolean
  kind: "text" | "number" | "date"
  contains?: string[]
}

export interface ResolvedMapping {
  [fieldKey: string]: string | null
}

export function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "")
}

export type MappingProvenance = "exact" | "contains" | "fuzzy" | null

export interface MappingProvenanceMap {
  [fieldKey: string]: MappingProvenance
}

export function mappingNeedsAttention(opts: {
  imperative?: boolean
  missingRequired: string[]
  provenance: MappingProvenanceMap
}): boolean {
  if (opts.imperative) return true
  if (opts.missingRequired.length > 0) return true
  return Object.values(opts.provenance).some((p) => p === "fuzzy")
}

export interface ResolveMappingResult {
  mapping: ResolvedMapping
  missingRequired: string[]
  provenance: MappingProvenanceMap
}

export function boundedDamerauLevenshtein(
  a: string,
  b: string,
  max: number,
): number {
  if (a === b) return 0
  const la = a.length
  const lb = b.length
  if (Math.abs(la - lb) > max) return max + 1
  if (la === 0) return lb
  if (lb === 0) return la

  let prevPrev: number[] = []
  let prev: number[] = Array.from({ length: lb + 1 }, (_, j) => j)
  let curr: number[] = Array.from({ length: lb + 1 }, () => 0)

  for (let i = 1; i <= la; i++) {
    curr[0] = i
    let rowMin = curr[0]!
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let val = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + cost,
      )
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, prevPrev[j - 2]! + 1)
      }
      curr[j] = val
      if (val < rowMin) rowMin = val
    }
    if (rowMin > max) return max + 1
    prevPrev = prev
    prev = curr
    curr = Array.from({ length: lb + 1 }, () => 0)
  }
  return prev[lb]!
}

function fuzzyThresholdForAlias(len: number): number | null {
  if (len < 4) return null
  return len <= 6 ? 1 : 2
}

export function resolveMapping(
  headers: string[],
  specs: UploadFieldSpec[],
): ResolveMappingResult {
  const normHeaders = headers.map(norm)
  const claimed = new Set<number>()
  const mapping: ResolvedMapping = {}
  const provenance: MappingProvenanceMap = {}
  for (const spec of specs) provenance[spec.key] = null

  for (const spec of specs) {
    let found = -1
    for (const alias of spec.aliases) {
      const a = norm(alias)
      const idx = normHeaders.findIndex(
        (h, i) => h === a && h !== "" && !claimed.has(i),
      )
      if (idx >= 0) {
        found = idx
        break
      }
    }
    mapping[spec.key] = found >= 0 ? headers[found]! : null
    if (found >= 0) {
      claimed.add(found)
      provenance[spec.key] = "exact"
    }
  }

  for (const spec of specs) {
    if (mapping[spec.key] !== null || !spec.contains?.length) continue
    const needles = spec.contains.map(norm).filter((n) => n !== "")
    const idx = normHeaders.findIndex(
      (h, i) =>
        h !== "" && !claimed.has(i) && needles.some((n) => h.includes(n)),
    )
    if (idx >= 0) {
      mapping[spec.key] = headers[idx]!
      claimed.add(idx)
      provenance[spec.key] = "contains"
    }
  }

  interface FuzzyPick {
    specKey: string
    headerIdx: number
    distance: number
    ambiguousWithinField: boolean
  }
  const picks: FuzzyPick[] = []
  for (const spec of specs) {
    if (mapping[spec.key] !== null) continue
    let bestIdx = -1
    let bestDist = Infinity
    let tie = false
    for (let i = 0; i < normHeaders.length; i++) {
      const h = normHeaders[i]!
      if (h === "" || claimed.has(i)) continue
      let headerDist = Infinity
      for (const alias of spec.aliases) {
        const a = norm(alias)
        const threshold = fuzzyThresholdForAlias(a.length)
        if (threshold === null) continue
        const d = boundedDamerauLevenshtein(h, a, threshold)
        if (d <= threshold && d < headerDist) headerDist = d
      }
      if (headerDist === Infinity) continue
      if (headerDist < bestDist) {
        bestDist = headerDist
        bestIdx = i
        tie = false
      } else if (headerDist === bestDist) {
        tie = true
      }
    }
    if (bestIdx >= 0) {
      picks.push({
        specKey: spec.key,
        headerIdx: bestIdx,
        distance: bestDist,
        ambiguousWithinField: tie,
      })
    }
  }
  const headerWantCount = new Map<number, number>()
  for (const p of picks) {
    headerWantCount.set(p.headerIdx, (headerWantCount.get(p.headerIdx) ?? 0) + 1)
  }
  for (const p of picks) {
    if (p.ambiguousWithinField) continue
    if ((headerWantCount.get(p.headerIdx) ?? 0) > 1) continue
    if (claimed.has(p.headerIdx)) continue
    mapping[p.specKey] = headers[p.headerIdx]!
    claimed.add(p.headerIdx)
    provenance[p.specKey] = "fuzzy"
  }

  const missingRequired = specs
    .filter((s) => s.required && mapping[s.key] === null)
    .map((s) => s.key)

  return { mapping, missingRequired, provenance }
}

export function overrideIndex(
  headers: string[],
  mappingOverride: ResolvedMapping,
  key: string,
): number {
  const header = mappingOverride[key]
  return header ? headers.indexOf(header) : -1
}
