import { normalizeSku } from "@/lib/contracts/normalize-sku"

export interface ExactMatchProduct {
  vendorItemNo: string
  onContract: boolean
  contractId: string | null
}

export type ExactProductMatch<T extends ExactMatchProduct> =
  | { kind: "none" }
  | { kind: "one"; product: T }
  | { kind: "choose"; options: T[] }

export function resolveExactProductMatch<T extends ExactMatchProduct>(
  products: readonly T[],
  itemNumber: string,
): ExactProductMatch<T> {
  const key = normalizeSku(itemNumber)
  if (!key) return { kind: "none" }
  const exact = products.filter((p) => normalizeSku(p.vendorItemNo) === key)
  const byContract = new Map<string, T>()
  for (const p of exact) {
    if (p.onContract && p.contractId && !byContract.has(p.contractId)) {
      byContract.set(p.contractId, p)
    }
  }
  if (byContract.size > 1) {
    return { kind: "choose", options: Array.from(byContract.values()) }
  }
  if (byContract.size === 1) {
    return { kind: "one", product: Array.from(byContract.values())[0] }
  }
  return exact.length > 0 ? { kind: "one", product: exact[0] } : { kind: "none" }
}
