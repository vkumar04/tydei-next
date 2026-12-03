import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { resolveSkuContract } from "@/lib/contracts/resolve-sku-contract"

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
  const resolution = resolveSkuContract(candidates, {
    poLineContractId: line.contractId ?? null,
    poContractId: line.poContractId ?? null,
  })
  if (resolution.kind === "resolved") return { kind: "contract", candidate: resolution.candidate }
  if (resolution.kind === "ambiguous") return { kind: "ambiguous", contractIds: resolution.contractIds }
  return { kind: "none" }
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
