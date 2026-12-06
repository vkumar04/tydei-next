import { describe, it, expect, vi, beforeEach } from "vitest"

const state = vi.hoisted(() => ({
  existing: [] as Array<{ vendorItemNo: string | null; extendedCost: number }>,
  created: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findUniqueOrThrow: async () => ({ id: "case-1" }),
    },
    caseSupply: {
      findMany: async () => state.existing,
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        state.created.push(...data)
        return { count: data.length }
      },
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn() }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))

import { importCaseSupplies } from "@/lib/actions/cases"

const line = {
  materialName: "Suture anchor",
  vendorItemNo: "AR-1934",
  usedCost: 250,
  quantity: 2,
  isOnContract: false,
}

beforeEach(() => {
  state.existing = []
  state.created = []
})

describe("importCaseSupplies duplicate handling (pre-Dec-1 behaviour)", () => {
  it("keeps identical lines that arrive in one import", async () => {
    const result = await importCaseSupplies({ caseId: "case-1", supplies: [line, { ...line }] })
    expect(result.imported).toBe(2)
    expect(state.created).toHaveLength(2)
    expect(state.created.reduce((s, r) => s + Number(r.extendedCost), 0)).toBe(1000)
  })

  it("skips a line already on the case by item number and extended cost", async () => {
    state.existing = [{ vendorItemNo: "AR-1934", extendedCost: 500 }]
    const result = await importCaseSupplies({
      caseId: "case-1",
      supplies: [line, { ...line, quantity: 3 }],
    })
    expect(result.imported).toBe(1)
    expect(state.created).toEqual([expect.objectContaining({ quantity: 3, extendedCost: 750 })])
  })

  it("skips every copy of a line that is already on the case", async () => {
    state.existing = [{ vendorItemNo: "AR-1934", extendedCost: 500 }]
    const result = await importCaseSupplies({ caseId: "case-1", supplies: [line, { ...line }] })
    expect(result.imported).toBe(0)
    expect(state.created).toHaveLength(0)
  })
})
