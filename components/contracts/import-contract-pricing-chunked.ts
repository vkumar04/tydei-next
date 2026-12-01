import type { ContractPricingItem } from "@/lib/actions/pricing-files-types"

export const CONTRACT_PRICING_CHUNK_SIZE = 2000

export interface ContractPricingChunkInput {
  contractId: string
  items: ContractPricingItem[]
  categoryRemap?: Record<string, string>
  mode: "replace" | "append"
  skipPostProcessing: boolean
}

export type ContractPricingChunkResult =
  | { ok: true; data: { imported: number } }
  | { ok: false; error: string }

export type ChunkedContractPricingResult =
  | { ok: true; imported: number }
  | { ok: false; error: string; completedRows: number; totalRows: number }

export async function importContractPricingChunked(opts: {
  contractId: string
  items: ContractPricingItem[]
  categoryRemap?: Record<string, string>
  importChunk: (input: ContractPricingChunkInput) => Promise<ContractPricingChunkResult>
  chunkSize?: number
  onProgress?: (done: number, total: number) => void
}): Promise<ChunkedContractPricingResult> {
  const chunkSize = opts.chunkSize ?? CONTRACT_PRICING_CHUNK_SIZE
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new Error("importContractPricingChunked: chunkSize must be a positive integer")
  }
  const total = opts.items.length
  const chunkCount = Math.max(1, Math.ceil(total / chunkSize))
  let imported = 0
  for (let index = 0; index < chunkCount; index++) {
    const start = index * chunkSize
    const res = await opts.importChunk({
      contractId: opts.contractId,
      items: opts.items.slice(start, start + chunkSize),
      categoryRemap: opts.categoryRemap,
      mode: index === 0 ? "replace" : "append",
      skipPostProcessing: index < chunkCount - 1,
    })
    if (!res.ok) {
      return { ok: false, error: res.error, completedRows: start, totalRows: total }
    }
    imported += res.data.imported
    opts.onProgress?.(Math.min(total, start + chunkSize), total)
  }
  return { ok: true, imported }
}
