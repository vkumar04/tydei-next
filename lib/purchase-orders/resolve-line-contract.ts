import { normalizeSku } from "@/lib/contracts/normalize-sku"

export interface LineContractCandidate {
  contractId: string
  contractName: string
  contractEffectiveDate: Date
  unitPrice: number
}

export interface LineContractRequest {
  unitPrice: number
  contractId?: string | null
}

export function poLineSkuKey(line: {
  vendorItemNo?: string | null
  sku?: string | null
}): string {
  return normalizeSku(line.vendorItemNo) || normalizeSku(line.sku)
}

export function poLineItemNumber(line: {
  vendorItemNo?: string | null
  sku?: string | null
}): string | null {
  const itemNo = line.vendorItemNo?.trim() || line.sku?.trim()
  return itemNo ? itemNo : null
}

function samePrice(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005
}

export function pickLineContract<T extends LineContractCandidate>(
  candidates: readonly T[],
  line: LineContractRequest,
): T | null {
  if (candidates.length === 0) return null
  if (line.contractId) {
    const requested = candidates.find((c) => c.contractId === line.contractId)
    if (requested) return requested
  }
  const ranked = [...candidates].sort((a, b) => {
    const aPrice = samePrice(a.unitPrice, line.unitPrice) ? 0 : 1
    const bPrice = samePrice(b.unitPrice, line.unitPrice) ? 0 : 1
    if (aPrice !== bPrice) return aPrice - bPrice
    const byDate =
      b.contractEffectiveDate.getTime() - a.contractEffectiveDate.getTime()
    if (byDate !== 0) return byDate
    return a.contractId < b.contractId ? -1 : a.contractId > b.contractId ? 1 : 0
  })
  return ranked[0]
}

export interface POContractSummary {
  contractId: string | null
  isOffContract: boolean
  contractIds: string[]
}

export function summarizePOContract(
  lines: readonly { contractId: string | null }[],
): POContractSummary {
  const contractIds = Array.from(
    new Set(
      lines
        .map((l) => l.contractId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ).sort()
  return {
    contractId: contractIds.length === 1 ? contractIds[0] : null,
    isOffContract: contractIds.length === 0,
    contractIds,
  }
}
