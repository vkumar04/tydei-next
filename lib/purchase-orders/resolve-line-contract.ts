import { normalizeSku } from "@/lib/contracts/normalize-sku"

export interface LineContractCandidate {
  contractId: string
  contractName: string
  contractEffectiveDate: Date
  unitPrice: number
}

export interface LineContractRequest {
  contractId?: string | null
  poContractId?: string | null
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

export type LineContractPick<T> =
  | { kind: "contract"; candidate: T }
  | { kind: "none" }
  | { kind: "ambiguous"; contractIds: string[] }

export function pickLineContract<T extends LineContractCandidate>(
  candidates: readonly T[],
  line: LineContractRequest,
): LineContractPick<T> {
  if (candidates.length === 0) return { kind: "none" }
  for (const preferred of [line.contractId, line.poContractId]) {
    if (!preferred) continue
    const match = candidates.find((c) => c.contractId === preferred)
    if (match) return { kind: "contract", candidate: match }
  }
  const byContract = new Map<string, T>()
  for (const c of candidates) {
    if (!byContract.has(c.contractId)) byContract.set(c.contractId, c)
  }
  if (byContract.size === 1) {
    return { kind: "contract", candidate: Array.from(byContract.values())[0] }
  }
  return {
    kind: "ambiguous",
    contractIds: Array.from(byContract.keys()).sort(),
  }
}

export interface POContractSummary {
  contractId: string | null
  isOffContract: boolean
  contractIds: string[]
}

export function summarizePOContract(
  lines: readonly {
    contractId: string | null
    ambiguousContractIds?: readonly string[]
  }[],
): POContractSummary {
  const contractIds = Array.from(
    new Set(
      lines
        .map((l) => l.contractId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ).sort()
  const hasAmbiguous = lines.some(
    (l) => (l.ambiguousContractIds?.length ?? 0) > 0,
  )
  return {
    contractId:
      contractIds.length === 1 && !hasAmbiguous ? contractIds[0] : null,
    isOffContract: contractIds.length === 0 && !hasAmbiguous,
    contractIds,
  }
}
