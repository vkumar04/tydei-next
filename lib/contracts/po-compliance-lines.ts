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
}

export function unlinkedPOLineSkuKeys(
  lines: readonly POComplianceLine[],
): string[] {
  const keys = new Set<string>()
  for (const line of lines) {
    if (line.lineContractId || line.poContractId) continue
    const key = poLineSkuKey(line)
    if (key) keys.add(key)
  }
  return Array.from(keys)
}

export function poLineBelongsToContract(
  line: POComplianceLine,
  contractId: string,
  candidatesBySku: ReadonlyMap<string, readonly POComplianceCandidate[]>,
): boolean {
  if (line.lineContractId) return line.lineContractId === contractId
  if (line.poContractId) return line.poContractId === contractId
  const key = poLineSkuKey(line)
  const time = line.orderDate.getTime()
  const inForce = (key ? (candidatesBySku.get(key) ?? []) : []).filter(
    (c) =>
      c.contractEffectiveDate.getTime() <= time &&
      c.contractExpirationDate.getTime() >= time,
  )
  const picked = pickLineContract(inForce, { unitPrice: line.unitPrice })
  return picked === null || picked.contractId === contractId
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
