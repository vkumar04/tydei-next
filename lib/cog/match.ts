import type { COGRecord } from "@/lib/generated/prisma/client"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

export type MatchMode =
  | "vendorItemNo"
  | "vendorAndDate"
  | "fuzzyVendorName"
  | "none"

export interface MatchResult {
  contractId: string | null
  mode: MatchMode
}

export interface PricingCandidate {
  contractId: string
  effectiveStart: Date
  effectiveEnd: Date
}

export interface ContractCandidate {
  id: string
  effectiveDate: Date
  expirationDate: Date
}

export interface ResolveContext {
  pricingByVendorItem: Map<string, PricingCandidate[]>
  activeContractsByVendor: Map<string, ContractCandidate[]>
  fuzzyVendorMatch: (name: string) => string | null
}

type Row = Pick<
  COGRecord,
  "vendorItemNo" | "vendorId" | "transactionDate" | "vendorName"
>

export function resolveContractForCOG(
  row: Row,
  ctx: ResolveContext,
): MatchResult {
  if (!row.transactionDate) return { contractId: null, mode: "none" }
  const txMs = row.transactionDate.getTime()

  const skuKey = normalizeSku(row.vendorItemNo)
  if (skuKey) {
    const candidates = ctx.pricingByVendorItem.get(skuKey) ?? []
    const hit = candidates.find(
      (c) =>
        txMs >= c.effectiveStart.getTime() && txMs <= c.effectiveEnd.getTime(),
    )
    if (hit) return { contractId: hit.contractId, mode: "vendorItemNo" }
  }

  if (row.vendorId) {
    const candidates = ctx.activeContractsByVendor.get(row.vendorId) ?? []
    const hit = candidates.find(
      (c) =>
        txMs >= c.effectiveDate.getTime() &&
        txMs <= c.expirationDate.getTime(),
    )
    if (hit) return { contractId: hit.id, mode: "vendorAndDate" }
  }

  if (row.vendorName) {
    const fuzzyVendorId = ctx.fuzzyVendorMatch(row.vendorName)
    if (fuzzyVendorId) {
      const candidates = ctx.activeContractsByVendor.get(fuzzyVendorId) ?? []
      const hit = candidates.find(
        (c) =>
          txMs >= c.effectiveDate.getTime() &&
          txMs <= c.expirationDate.getTime(),
      )
      if (hit) return { contractId: hit.id, mode: "fuzzyVendorName" }
    }
  }

  return { contractId: null, mode: "none" }
}
