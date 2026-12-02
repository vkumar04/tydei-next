export function levenshtein(a: string, b: string): number {
  const n = a.length
  const m = b.length
  if (n === 0) return m
  if (m === 0) return n

  let prev = Array.from({ length: m + 1 }, () => 0)
  let curr = Array.from({ length: m + 1 }, () => 0)
  for (let j = 0; j <= m; j++) prev[j] = j

  for (let i = 1; i <= n; i++) {
    curr[0] = i
    for (let j = 1; j <= m; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + cost,
      )
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }

  return prev[m]
}

export function similarityRatio(a: string, b: string): number {
  const aLower = a.toLowerCase()
  const bLower = b.toLowerCase()
  if (aLower.length === 0 && bLower.length === 0) return 1
  if (aLower.length === 0 || bLower.length === 0) return 0

  const distance = levenshtein(aLower, bLower)
  const maxLen = Math.max(aLower.length, bLower.length)
  return 1 - distance / maxLen
}

const CORPORATE_SUFFIXES = [
  "incorporated",
  "corporation",
  "limited",
  "company",
  "inc",
  "llc",
  "corp",
  "ltd",
  "co",
]

export function normalizeVendorName(name: string): string {
  let out = name.toLowerCase()
  out = out.replace(/[.,/#!?$%^&*;:{}=\-_`~()'"]/g, " ")

  let changed = true
  while (changed) {
    changed = false
    out = out.trim().replace(/\s+/g, " ")
    for (const suffix of CORPORATE_SUFFIXES) {
      const re = new RegExp(`(^|\\s)${suffix}$`)
      if (re.test(out)) {
        out = out.replace(re, "").trim()
        changed = true
      }
    }
  }

  return out.replace(/\s+/g, " ").trim()
}

export interface VendorCandidate {
  id: string
  name: string
  aliases?: string[]
}

export interface VendorMatchProposal {
  candidate: VendorCandidate
  confidence: number
  reason: string
}

export function proposeVendorMatches(
  input: string,
  candidates: VendorCandidate[],
  options: { topN?: number; minConfidence?: number } = {},
): VendorMatchProposal[] {
  const topN = options.topN ?? 5
  const minConfidence = options.minConfidence ?? 0.7

  const normalizedInput = normalizeVendorName(input)
  if (!normalizedInput) return []

  const proposals: VendorMatchProposal[] = []

  for (const candidate of candidates) {
    const nameScore = similarityRatio(normalizedInput, normalizeVendorName(candidate.name))
    let bestScore = nameScore
    let bestReason = "name match"

    for (const alias of candidate.aliases ?? []) {
      const aliasScore = similarityRatio(normalizedInput, normalizeVendorName(alias))
      if (aliasScore > bestScore) {
        bestScore = aliasScore
        bestReason = `alias match (${alias})`
      }
    }

    if (bestScore >= minConfidence) {
      proposals.push({
        candidate,
        confidence: bestScore,
        reason: bestReason,
      })
    }
  }

  proposals.sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence
    return a.candidate.id < b.candidate.id ? -1 : a.candidate.id > b.candidate.id ? 1 : 0
  })

  return proposals.slice(0, topN)
}
