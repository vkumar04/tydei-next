import { describe, expect, it, vi } from "vitest"
import {
  CONTRACT_PRICING_CHUNK_SIZE,
  importContractPricingChunked,
  type ContractPricingChunkInput,
  type ContractPricingChunkResult,
} from "@/components/contracts/import-contract-pricing-chunked"
import type { ContractPricingItem } from "@/lib/actions/pricing-files-types"

function items(count: number): ContractPricingItem[] {
  return Array.from({ length: count }, (_, i) => ({
    vendorItemNo: `SKU-${200000 + i}-A`,
    description: `Cortical screw 3.5mm x ${20 + (i % 40)}mm titanium sterile`,
    category: "Orthopedics - Trauma",
    unitPrice: 1234.56,
    listPrice: 2000,
    uom: "EA",
    effectiveDate: "2026-01-01",
    expirationDate: "2028-12-31",
    carveOutPercent: 0.03,
  }))
}

function recorder() {
  const calls: ContractPricingChunkInput[] = []
  const importChunk = vi.fn(async (input: ContractPricingChunkInput): Promise<ContractPricingChunkResult> => {
    calls.push(input)
    return { ok: true, data: { imported: input.items.length } }
  })
  return { calls, importChunk }
}

describe("importContractPricingChunked", () => {
  it("keeps every chunk well under the 10MB server-action body limit", () => {
    const bytes = new TextEncoder().encode(JSON.stringify(items(CONTRACT_PRICING_CHUNK_SIZE))).byteLength
    expect(bytes).toBeLessThan(2 * 1024 * 1024)
  })

  it("sends a small file as one replace call that runs post-processing", async () => {
    const { calls, importChunk } = recorder()
    const res = await importContractPricingChunked({ contractId: "c1", items: items(10), importChunk })
    expect(res).toEqual({ ok: true, imported: 10 })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ contractId: "c1", mode: "replace", skipPostProcessing: false })
  })

  it("still makes one replace call for an empty file", async () => {
    const { calls, importChunk } = recorder()
    const res = await importContractPricingChunked({ contractId: "c1", items: [], importChunk })
    expect(res).toEqual({ ok: true, imported: 0 })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ items: [], mode: "replace", skipPostProcessing: false })
  })

  it("replaces once, appends the rest, and post-processes only on the final chunk", async () => {
    const { calls, importChunk } = recorder()
    const progress: Array<[number, number]> = []
    const remap = { Trauma: "Orthopedics - Trauma" }
    const res = await importContractPricingChunked({
      contractId: "c1",
      items: items(50_000),
      categoryRemap: remap,
      importChunk,
      onProgress: (done, total) => progress.push([done, total]),
    })
    expect(res).toEqual({ ok: true, imported: 50_000 })
    expect(calls).toHaveLength(25)
    expect(calls.map((c) => c.mode)).toEqual(["replace", ...Array<"append">(24).fill("append")])
    expect(calls.map((c) => c.skipPostProcessing)).toEqual([...Array<boolean>(24).fill(true), false])
    expect(calls.every((c) => c.categoryRemap === remap)).toBe(true)
    expect(calls.flatMap((c) => c.items).map((i) => i.vendorItemNo)).toEqual(items(50_000).map((i) => i.vendorItemNo))
    expect(progress.at(-1)).toEqual([50_000, 50_000])
    expect(progress).toHaveLength(25)
  })

  it("stops at the first failing chunk and reports how many rows landed", async () => {
    const importChunk = vi.fn(async (input: ContractPricingChunkInput): Promise<ContractPricingChunkResult> =>
      input.mode === "append" && importChunk.mock.calls.length === 3
        ? { ok: false, error: "timeout" }
        : { ok: true, data: { imported: input.items.length } },
    )
    const res = await importContractPricingChunked({ contractId: "c1", items: items(9_000), importChunk, chunkSize: 2_000 })
    expect(res).toEqual({ ok: false, error: "timeout", completedRows: 4_000, totalRows: 9_000 })
    expect(importChunk).toHaveBeenCalledTimes(3)
  })

  it("rejects a non-positive chunk size", async () => {
    const { importChunk } = recorder()
    await expect(importContractPricingChunked({ contractId: "c1", items: items(1), importChunk, chunkSize: 0 })).rejects.toThrow(
      /positive integer/,
    )
  })
})
