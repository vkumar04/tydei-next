import {
  pickLineContract,
  poLineSkuKey,
  type LineContractCandidate,
} from "@/lib/purchase-orders/resolve-line-contract"

export interface POComplianceLine {
  lineContractId: string | null
  poContractId: string | null
  vendorItemNo: string | null
  sku: string | null
  unitPrice: number
  orderDate: Date
}

export interface POComplianceCandidate extends LineContractCandidate {
  contractExpirationDate: Date
  pricingEffectiveDate?: Date | null
  pricingExpirationDate?: Date | null
}

export function unlinkedPOLineSkuKeys(
  lines: readonly POComplianceLine[],
): string[] {
  const keys = new Set<string>()
  for (const line of lines) {
    if (line.lineContractId) continue
    const key = poLineSkuKey(line)
    if (key) keys.add(key)
  }
  return Array.from(keys)
}

function candidateInForce(c: POComplianceCandidate, time: number): boolean {
  if (c.contractEffectiveDate.getTime() > time) return false
  if (c.contractExpirationDate.getTime() < time) return false
  if (c.pricingEffectiveDate && c.pricingEffectiveDate.getTime() > time) return false
  if (c.pricingExpirationDate && c.pricingExpirationDate.getTime() < time) return false
  return true
}

export type POLineAttribution =
  | { kind: "contract"; contractId: string }
  | { kind: "off_contract" }
  | { kind: "ambiguous"; contractIds: string[] }

export function poLineAttribution(
  line: POComplianceLine,
  candidatesBySku: ReadonlyMap<string, readonly POComplianceCandidate[]>,
): POLineAttribution {
  if (line.lineContractId) {
    return { kind: "contract", contractId: line.lineContractId }
  }
  const key = poLineSkuKey(line)
  const time = line.orderDate.getTime()
  const inForce = (key ? (candidatesBySku.get(key) ?? []) : []).filter((c) =>
    candidateInForce(c, time),
  )
  const pick = pickLineContract(inForce, { poContractId: line.poContractId })
  if (pick.kind === "contract") {
    return { kind: "contract", contractId: pick.candidate.contractId }
  }
  if (pick.kind === "ambiguous") {
    return { kind: "ambiguous", contractIds: pick.contractIds }
  }
  return { kind: "off_contract" }
}

export function poLineCountsForCompliance(
  attribution: POLineAttribution,
  contractId: string,
): boolean {
  if (attribution.kind === "off_contract") return true
  if (attribution.kind === "contract") return attribution.contractId === contractId
  return attribution.contractIds.includes(contractId)
}

export function poLineCountsForRebate(
  attribution: POLineAttribution,
  contractId: string,
): boolean {
  return attribution.kind === "contract" && attribution.contractId === contractId
}

export function poLineBelongsToContract(
  line: POComplianceLine,
  contractId: string,
  candidatesBySku: ReadonlyMap<string, readonly POComplianceCandidate[]>,
): boolean {
  return poLineCountsForCompliance(poLineAttribution(line, candidatesBySku), contractId)
}

export function poLinesForContract<T extends POComplianceLine>(input: {
  contractId: string
  candidatesBySku: ReadonlyMap<string, readonly POComplianceCandidate[]>
  lines: readonly T[]
}): T[] {
  return input.lines.filter((line) =>
    poLineBelongsToContract(line, input.contractId, input.candidatesBySku),
  )
}
