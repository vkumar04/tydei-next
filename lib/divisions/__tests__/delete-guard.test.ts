import { describe, expect, it, vi } from "vitest"
import type { Prisma } from "@/lib/generated/prisma/client"
import { assertDivisionsDeletable } from "@/lib/divisions/delete-guard"

function fakeTx(counts: { contracts: number }) {
  const order: string[] = []
  const tx = {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      order.push(`${strings.join("?").trim()}|${values.join(",")}`)
      return 1
    }),
    vendorDivision: {
      findMany: vi.fn(async () => {
        order.push("count")
        return [
          {
            name: "Recon",
            _count: {
              contracts: counts.contracts,
              pendingContracts: 0,
              dividendProposals: 0,
              payorVolumeDatasets: 0,
              proformaStatements: 0,
            },
          },
        ]
      }),
    },
  }
  return { tx: tx as unknown as Prisma.TransactionClient, order }
}

describe("assertDivisionsDeletable", () => {
  it("locks every division FOR UPDATE, in id order, before counting what references it", async () => {
    const { tx, order } = fakeTx({ contracts: 0 })
    await assertDivisionsDeletable(tx, "v1", ["d-b", "d-a"])
    expect(order).toEqual([
      'SELECT 1 FROM "vendor_division" WHERE "id" = ? AND "vendorId" = ? FOR UPDATE|d-a,v1',
      'SELECT 1 FROM "vendor_division" WHERE "id" = ? AND "vendorId" = ? FOR UPDATE|d-b,v1',
      "count",
    ])
  })

  it("still refuses a division that has contracts after taking the lock", async () => {
    const { tx, order } = fakeTx({ contracts: 2 })
    await expect(assertDivisionsDeletable(tx, "v1", ["d-a"])).rejects.toThrow(/2 contract\(s\)/)
    expect(order[0]).toContain("FOR UPDATE")
  })

  it("takes no lock and runs no query when nothing is removed", async () => {
    const { tx, order } = fakeTx({ contracts: 0 })
    await assertDivisionsDeletable(tx, "v1", [])
    expect(order).toEqual([])
  })
})
