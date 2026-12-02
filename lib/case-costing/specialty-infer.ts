export type Specialty =
  | "Orthopedics"
  | "Spine"
  | "Cardiac"
  | "General"
  | "Unknown"

const CPT_PREFIX_RULES: Array<{ prefixes: string[]; specialty: Specialty }> = [
  { prefixes: ["27", "29"], specialty: "Orthopedics" },
  { prefixes: ["22", "63"], specialty: "Spine" },
  { prefixes: ["33"], specialty: "Cardiac" },
  { prefixes: ["43", "44"], specialty: "General" },
]

export function inferSpecialty(cptCode: string | null | undefined): Specialty {
  if (!cptCode || typeof cptCode !== "string") return "Unknown"
  const trimmed = cptCode.trim()
  if (trimmed.length < 2) return "Unknown"
  const prefix = trimmed.slice(0, 2)
  for (const rule of CPT_PREFIX_RULES) {
    if (rule.prefixes.includes(prefix)) return rule.specialty
  }
  return "Unknown"
}

export function inferDominantSpecialty(cptCodes: string[]): Specialty {
  if (cptCodes.length === 0) return "Unknown"
  const counts = new Map<Specialty, number>()
  for (const code of cptCodes) {
    const s = inferSpecialty(code)
    counts.set(s, (counts.get(s) ?? 0) + 1)
  }
  const hasKnown = Array.from(counts.entries()).some(
    ([s, c]) => s !== "Unknown" && c > 0,
  )
  const candidates = hasKnown
    ? Array.from(counts.entries()).filter(([s]) => s !== "Unknown")
    : Array.from(counts.entries())
  candidates.sort((a, b) => b[1] - a[1])
  return candidates[0]?.[0] ?? "Unknown"
}
