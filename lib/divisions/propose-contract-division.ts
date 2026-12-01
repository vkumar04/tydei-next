import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"

export type ContractDivisionSource = "pending_contract" | "vendor_cog" | "category"

export interface ContractDivisionEvidence {
  pendingDivisionIds: string[]
  cogDivisionCounts: Record<string, number>
  contractCategories: string[]
  divisions: { id: string; categories: string[] }[]
}

export type ContractDivisionProposal =
  | { divisionId: string; source: ContractDivisionSource; detail: string }
  | { divisionId: null; reason: string }

function single<T>(values: T[]): T | undefined {
  const unique = Array.from(new Set(values))
  return unique.length === 1 ? unique[0] : undefined
}

export function proposeContractDivision(
  evidence: ContractDivisionEvidence,
): ContractDivisionProposal {
  const validIds = new Set(evidence.divisions.map((d) => d.id))

  const pending = evidence.pendingDivisionIds.filter((id) => validIds.has(id))
  const pendingPick = single(pending)
  const pendingConflict = new Set(pending).size > 1

  const cogEntries = Object.entries(evidence.cogDivisionCounts).filter(
    ([id, n]) => validIds.has(id) && n > 0,
  )
  const cogPick = cogEntries.length === 1 ? cogEntries[0][0] : undefined

  const contractKeys = new Set(
    evidence.contractCategories.map(canonicalizeCategoryName).filter((k) => k !== ""),
  )
  const categoryMatches = evidence.divisions.filter((d) =>
    d.categories.some((c) => contractKeys.has(canonicalizeCategoryName(c))),
  )

  if (pendingPick) {
    if (cogPick !== undefined && cogPick !== pendingPick) {
      return { divisionId: null, reason: "submission stamp disagrees with vendor COG rows" }
    }
    if (categoryMatches.length > 0 && !categoryMatches.some((d) => d.id === pendingPick)) {
      return { divisionId: null, reason: "submission stamp disagrees with contract categories" }
    }
    return {
      divisionId: pendingPick,
      source: "pending_contract",
      detail: `${pending.length} approved submission stamp(s)`,
    }
  }

  if (!pendingConflict && cogPick !== undefined) {
    const n = evidence.cogDivisionCounts[cogPick]
    return { divisionId: cogPick, source: "vendor_cog", detail: `${n} stamped vendor COG row(s)` }
  }

  const candidateIds = new Set<string>([
    ...pending,
    ...cogEntries.map(([id]) => id),
  ])
  const narrowed =
    candidateIds.size > 0
      ? categoryMatches.filter((d) => candidateIds.has(d.id))
      : categoryMatches
  if (narrowed.length === 1) {
    return {
      divisionId: narrowed[0].id,
      source: "category",
      detail: `category match (${Array.from(contractKeys).join(", ")})`,
    }
  }

  if (pendingConflict) return { divisionId: null, reason: "conflicting submission stamps" }
  if (cogEntries.length > 1) return { divisionId: null, reason: "vendor COG rows span several divisions" }
  if (narrowed.length > 1) return { divisionId: null, reason: "categories match several divisions" }
  return { divisionId: null, reason: "no division evidence" }
}
