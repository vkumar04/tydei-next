export type SkuContractSource = "po_line" | "po" | "only_contract"

export interface SkuContractLinks {
  poLineContractId: string | null
  poContractId: string | null
}

export type SkuContractResolution<C extends { contractId: string }> =
  | { kind: "resolved"; candidate: C; source: SkuContractSource; otherContractCount: number }
  | { kind: "ambiguous"; contractCount: number; contractIds: string[] }
  | { kind: "none" }

export function resolveSkuContract<C extends { contractId: string }>(
  inForceCandidates: readonly C[],
  links: SkuContractLinks,
): SkuContractResolution<C> {
  const distinct: C[] = []
  const seen = new Set<string>()
  for (const c of inForceCandidates) {
    if (seen.has(c.contractId)) continue
    seen.add(c.contractId)
    distinct.push(c)
  }
  if (distinct.length === 0) return { kind: "none" }
  const others = distinct.length - 1
  const byPoLine = links.poLineContractId
    ? distinct.find((c) => c.contractId === links.poLineContractId)
    : undefined
  if (byPoLine) return { kind: "resolved", candidate: byPoLine, source: "po_line", otherContractCount: others }
  const byPo = links.poContractId
    ? distinct.find((c) => c.contractId === links.poContractId)
    : undefined
  if (byPo) return { kind: "resolved", candidate: byPo, source: "po", otherContractCount: others }
  if (distinct.length === 1) {
    return { kind: "resolved", candidate: distinct[0]!, source: "only_contract", otherContractCount: 0 }
  }
  return {
    kind: "ambiguous",
    contractCount: distinct.length,
    contractIds: distinct.map((c) => c.contractId).sort(),
  }
}
