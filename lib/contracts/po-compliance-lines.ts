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

export function poLineAttributedContractId(
  line: POComplianceLine,
  candidatesBySku: ReadonlyMap<string, readonly POComplianceCandidate[]>,
): string | null {
  if (line.lineContractId) return line.lineContractId
  const key = poLineSkuKey(line)
  const time = line.orderDate.getTime()
  const inForce = (key ? (candidatesBySku.get(key) ?? []) : []).filter((c) =>
    candidateInForce(c, time),
  )
  const picked = pickLineContract(inForce, {
    unitPrice: line.unitPrice,
    contractId: line.poContractId,
  })
  return picked?.contractId ?? null
}

export function poLineBelongsToContract(
  line: POComplianceLine,
  contractId: string,
  candidatesBySku: ReadonlyMap<string, readonly POComplianceCandidate[]>,
): boolean {
  const attributed = poLineAttributedContractId(line, candidatesBySku)
  return attributed === null || attributed === contractId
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
