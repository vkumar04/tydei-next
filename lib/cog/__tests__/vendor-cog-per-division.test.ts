import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Prisma } from "@/lib/generated/prisma/client"

type ContractRow = {
  id: string
  vendorId: string
  vendorDivisionId: string | null
  additionalVendorIds: string[]
  status: "active"
  effectiveDate: Date
  expirationDate: Date
  pricingItems: { vendorItemNo: string; unitPrice: number }[]
}

type CogRow = {
  id: string
  vendorDivisionId: string | null
  vendorItemNo: string | null
  manufacturerNo: string | null
  inventoryNumber: string | null
  vendorName: string | null
  transactionDate: Date
  unitCost: number
  quantity: number
  matchStatus: string
  contractId: string | null
  contractPrice: number | null
  isOnContract: boolean
  savingsAmount: number | null
  variancePercent: number | null
  uomMismatch: boolean
  savingsSuppressedReason: string | null
}

const state = vi.hoisted(() => ({
  divisions: [] as { id: string }[],
  contracts: [] as unknown[],
  rows: [] as unknown[],
  contractScopes: [] as (string[] | undefined)[],
  recordWheres: [] as unknown[],
  writes: [] as { id: string; matchStatus: string; contractId: string | null }[],
  failFor: null as string | null,
}))

vi.mock("@/lib/actions/contracts-vendor-auth", () => ({
  contractsOwnedByVendor: (vendorId: string, divisionIds: string[] | undefined) => ({
    vendorId,
    divisionIds,
  }),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    vendorDivision: {
      findMany: vi.fn(async () => state.divisions),
    },
    contract: {
      findMany: vi.fn(
        async (args: { where: { vendorId: string; divisionIds: string[] | undefined } }) => {
          if (state.failFor === args.where.vendorId) throw new Error("statement timeout")
          state.contractScopes.push(args.where.divisionIds)
          const divisionIds = args.where.divisionIds
          return (state.contracts as ContractRow[]).filter(
            (c) =>
              divisionIds === undefined ||
              c.vendorDivisionId === null ||
              divisionIds.includes(c.vendorDivisionId),
          )
        },
      ),
    },
    vendorCogRecord: {
      findMany: vi.fn(async (args: { where: Prisma.VendorCogRecordWhereInput }) => {
        state.recordWheres.push(args.where)
        const where = args.where
        const rows = state.rows as CogRow[]
        if (Array.isArray(where.AND)) return rows.filter((r) => r.vendorDivisionId === null)
        const scope = where.vendorDivisionId as { in: string[] } | undefined
        return scope ? rows.filter((r) => scope.in.includes(r.vendorDivisionId ?? "")) : rows
      }),
    },
    $executeRaw: vi.fn(async (sql: Prisma.Sql) => {
      const v = sql.values
      for (let i = 0; i < v.length; i += 10) {
        state.writes.push({
          id: v[i] as string,
          matchStatus: v[i + 1] as string,
          contractId: v[i + 2] as string | null,
        })
      }
      return v.length / 10
    }),
  },
}))

import {
  recomputeVendorCogPerDivision,
  rematchVendorCogForVendors,
} from "@/lib/cog/vendor-cog-recompute"

const start = new Date("2024-01-01")
const end = new Date("2027-01-01")

function contract(id: string, vendorDivisionId: string | null, sku: string): ContractRow {
  return {
    id,
    vendorId: "v-1",
    vendorDivisionId,
    additionalVendorIds: [],
    status: "active",
    effectiveDate: start,
    expirationDate: end,
    pricingItems: [{ vendorItemNo: sku, unitPrice: 100 }],
  }
}

function cogRow(id: string, vendorDivisionId: string | null, sku: string, contractId: string | null): CogRow {
  return {
    id,
    vendorDivisionId,
    vendorItemNo: sku,
    manufacturerNo: null,
    inventoryNumber: null,
    vendorName: null,
    transactionDate: new Date("2025-06-01"),
    unitCost: 100,
    quantity: 1,
    matchStatus: contractId ? "on_contract" : "off_contract_item",
    contractId,
    contractPrice: contractId ? 100 : null,
    isOnContract: contractId !== null,
    savingsAmount: contractId ? 0 : null,
    variancePercent: null,
    uomMismatch: false,
    savingsSuppressedReason: null,
  }
}

beforeEach(() => {
  state.divisions = []
  state.contracts = []
  state.rows = []
  state.contractScopes = []
  state.recordWheres = []
  state.writes = []
  state.failFor = null
})

describe("recomputeVendorCogPerDivision", () => {
  it("clears rows still pointing at a contract that no longer exists", async () => {
    state.contracts = [contract("c-kept", null, "KEPT-1")]
    state.rows = [
      cogRow("r-stale-1", null, "GONE-1", "c-deleted"),
      cogRow("r-stale-2", null, "GONE-2", "c-deleted"),
      cogRow("r-kept", null, "KEPT-1", "c-kept"),
    ]

    const summary = await recomputeVendorCogPerDivision("v-1")

    expect(summary.total).toBe(3)
    expect(summary.updated).toBe(2)
    expect(state.writes).toEqual([
      { id: "r-stale-1", matchStatus: "off_contract_item", contractId: null },
      { id: "r-stale-2", matchStatus: "off_contract_item", contractId: null },
    ])
  })

  it("matches each division's rows only against contracts that division can see", async () => {
    state.divisions = [{ id: "div-a" }, { id: "div-b" }]
    state.contracts = [
      contract("c-a", "div-a", "SKU-A"),
      contract("c-b", "div-b", "SKU-B"),
      contract("c-shared", null, "SKU-S"),
    ]
    state.rows = [
      cogRow("r-a-own", "div-a", "SKU-A", null),
      cogRow("r-a-other", "div-a", "SKU-B", "c-deleted"),
      cogRow("r-b-shared", "div-b", "SKU-S", null),
      cogRow("r-none", null, "SKU-B", null),
    ]

    await recomputeVendorCogPerDivision("v-1")

    expect(state.contractScopes).toEqual([["div-a"], ["div-b"], undefined])
    expect(state.recordWheres).toEqual([
      { vendorId: "v-1", vendorDivisionId: { in: ["div-a"] } },
      { vendorId: "v-1", vendorDivisionId: { in: ["div-b"] } },
      { AND: [{ vendorId: "v-1" }, { vendorDivisionId: null }] },
    ])
    const byId = new Map(state.writes.map((w) => [w.id, w]))
    expect(byId.get("r-a-own")).toMatchObject({ matchStatus: "on_contract", contractId: "c-a" })
    expect(byId.get("r-a-other")).toMatchObject({ matchStatus: "off_contract_item", contractId: null })
    expect(byId.get("r-b-shared")).toMatchObject({ matchStatus: "on_contract", contractId: "c-shared" })
    expect(byId.get("r-none")).toMatchObject({ matchStatus: "on_contract", contractId: "c-b" })
  })
})

describe("rematchVendorCogForVendors", () => {
  it("runs once per distinct vendor and reports a failure without stopping the rest", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    state.failFor = "v-bad"

    const failures = await rematchVendorCogForVendors(["v-bad", "v-1", "v-1"], {
      action: "deleteContract",
      contractId: "c-deleted",
    })

    expect(failures).toEqual([
      { step: "vendor-cog-rematch (vendor v-bad)", reason: "statement timeout" },
    ])
    expect(state.contractScopes).toEqual([undefined])
    expect(errorSpy).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })
})
