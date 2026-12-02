import { describe, it, expect, vi, beforeEach } from "vitest"

const { getContractsMock } = vi.hoisted(() => ({
  getContractsMock: vi.fn(),
}))

vi.mock("@/lib/actions/contracts/list", () => ({
  getContracts: getContractsMock,
}))
vi.mock("@/lib/actions/contracts/get-contract", () => ({
  getContract: vi.fn(),
}))
vi.mock("@/lib/actions/contracts/stats", () => ({
  getContractStats: vi.fn(),
}))
vi.mock("@/lib/actions/contracts/create", () => ({
  createContractSafe: vi.fn(),
}))
vi.mock("@/lib/actions/contracts/update", () => ({
  updateContract: vi.fn(),
}))
vi.mock("@/lib/actions/contracts/delete", () => ({
  deleteContract: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import {
  CONTRACTS_EXPORT_ROW_CAP,
  fetchContractsForExport,
  summarizeContractsExport,
} from "@/hooks/use-contracts"

function serve(total: number) {
  getContractsMock.mockImplementation(
    ({ page = 1, pageSize = 20 }: { page?: number; pageSize?: number }) => {
      const start = (page - 1) * pageSize
      const count = Math.max(0, Math.min(pageSize, total - start))
      return Promise.resolve({
        contracts: Array.from({ length: count }, (_, i) => ({
          id: `c-${start + i}`,
        })),
        total,
      })
    },
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("fetchContractsForExport", () => {
  it("returns every matching contract, not the first list page", async () => {
    serve(45)
    const { rows, total, capped } = await fetchContractsForExport("fac-1")
    expect(rows).toHaveLength(45)
    expect(total).toBe(45)
    expect(capped).toBe(false)
  })

  it("pages past the first request when the match is larger", async () => {
    serve(250)
    const { rows, total, capped } = await fetchContractsForExport("fac-1")
    expect(rows).toHaveLength(250)
    expect(total).toBe(250)
    expect(capped).toBe(false)
    expect(getContractsMock).toHaveBeenCalledTimes(3)
    expect(getContractsMock.mock.calls.map((c) => c[0].page)).toEqual([1, 2, 3])
  })

  it("reports the truncation instead of hiding it when the cap bites", async () => {
    serve(CONTRACTS_EXPORT_ROW_CAP + 500)
    const { rows, total, capped } = await fetchContractsForExport("fac-1")
    expect(rows).toHaveLength(CONTRACTS_EXPORT_ROW_CAP)
    expect(total).toBe(CONTRACTS_EXPORT_ROW_CAP + 500)
    expect(capped).toBe(true)
  })

  it("exports the same filtered set the table is showing", async () => {
    serve(10)
    await fetchContractsForExport("fac-1", {
      status: "active",
      search: "ortho",
      facilityScope: "shared",
      pageSize: 100,
    })
    const call = getContractsMock.mock.calls[0][0]
    expect(call).toMatchObject({
      facilityId: "fac-1",
      status: "active",
      search: "ortho",
      facilityScope: "shared",
    })
  })

  it("survives an empty result set", async () => {
    serve(0)
    const { rows, total, capped } = await fetchContractsForExport("fac-1")
    expect(rows).toEqual([])
    expect(total).toBe(0)
    expect(capped).toBe(false)
    expect(getContractsMock).toHaveBeenCalledTimes(1)
  })

  it("reports `capped` whenever rows are missing, not only when the cap bit", async () => {
    getContractsMock.mockImplementation(({ page = 1 }: { page?: number }) =>
      Promise.resolve({
        contracts:
          page === 1
            ? Array.from({ length: 40 }, (_, i) => ({ id: `c-${i}` }))
            : [],
        total: 300,
      }),
    )
    const { rows, total, capped } = await fetchContractsForExport("fac-1")
    expect(rows).toHaveLength(40)
    expect(total).toBe(300)
    expect(capped).toBe(true)
  })
})

describe("summarizeContractsExport", () => {
  const stamp = "2026-07-28"

  it("labels the cap in BOTH the toast and the filename", () => {
    const s = summarizeContractsExport({
      exportedCount: CONTRACTS_EXPORT_ROW_CAP,
      fetchedCount: CONTRACTS_EXPORT_ROW_CAP,
      total: 4200,
      capped: true,
      narrowed: false,
      stamp,
    })
    expect(s.tone).toBe("warning")
    expect(s.filename).toBe(
      `contracts-${stamp}-first-${CONTRACTS_EXPORT_ROW_CAP}-of-4200.csv`,
    )
    expect(s.message).toContain("4200")
    expect(s.message).toContain(String(CONTRACTS_EXPORT_ROW_CAP))
  })

  it("keeps the filename's two numbers on ONE scope when a facility narrowing is active", () => {
    const s = summarizeContractsExport({
      exportedCount: 12,
      fetchedCount: CONTRACTS_EXPORT_ROW_CAP,
      total: 4200,
      capped: true,
      narrowed: true,
      stamp,
    })
    expect(s.filename).not.toContain("first-12-of")
    expect(s.filename).toBe(
      `contracts-${stamp}-first-${CONTRACTS_EXPORT_ROW_CAP}-of-4200.csv`,
    )
    expect(s.message).toMatch(/12 contracts for the selected facility/)
    expect(s.message).toContain("not in the file")
  })

  it("says the narrowing out loud when it shrinks a complete result set", () => {
    const s = summarizeContractsExport({
      exportedCount: 3,
      fetchedCount: 40,
      total: 40,
      capped: false,
      narrowed: true,
      stamp,
    })
    expect(s.tone).toBe("success")
    expect(s.filename).toBe(`contracts-${stamp}.csv`)
    expect(s.message).toMatch(/narrowed to the selected facility/)
  })

  it("makes no coverage claim when nothing is capped or narrowed", () => {
    const s = summarizeContractsExport({
      exportedCount: 40,
      fetchedCount: 40,
      total: 40,
      capped: false,
      narrowed: false,
      stamp,
    })
    expect(s.tone).toBe("success")
    expect(s.message).toBe("Exported 40 contracts.")
    expect(s.filename).toBe(`contracts-${stamp}.csv`)
  })

  it("never claims a successful export of zero rows", () => {
    const s = summarizeContractsExport({
      exportedCount: 0,
      fetchedCount: 40,
      total: 40,
      capped: false,
      narrowed: true,
      stamp,
    })
    expect(s.tone).toBe("info")
    expect(s.message).toMatch(/nothing to export/)
  })
})
