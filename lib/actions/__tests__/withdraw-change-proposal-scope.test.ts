import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

function matches(row: Row, where: unknown): boolean {
  if (where === null || typeof where !== "object") return true
  return Object.entries(where as Row).every(([key, cond]) => {
    if (key === "AND") return (cond as unknown[]).every((w) => matches(row, w))
    if (key === "OR") return (cond as unknown[]).some((w) => matches(row, w))
    if (key === "NOT") return !matches(row, cond)
    const value = row[key]
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
      const op = cond as Row
      if ("in" in op) return (op.in as unknown[]).includes(value)
      if ("has" in op) return Array.isArray(value) && value.includes(op.has)
      if ("not" in op) return value !== op.not
      return true
    }
    return value === cond
  })
}

const state = vi.hoisted(() => ({
  caller: { vendorId: "v-a", divisionIds: undefined as string[] | undefined },
  canMutate: true,
  proposals: [] as Record<string, unknown>[],
}))

const CONTRACTS: Row[] = [
  { id: "c-own", vendorId: "v-a", vendorDivisionId: null, additionalVendorIds: [] },
  { id: "c-div2", vendorId: "v-a", vendorDivisionId: "div-2", additionalVendorIds: [] },
  { id: "c-grouped", vendorId: "v-b", vendorDivisionId: null, additionalVendorIds: ["v-a"] },
]

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: state.caller.vendorId, name: "Caller" },
    user: { id: "u-1" },
    divisionIds: state.caller.divisionIds,
  })),
  callerVendorDivisionIds: vi.fn(async () => state.caller.divisionIds),
}))

vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn(async () => {
    if (!state.canMutate) {
      const { AccessDeniedError } = await import("@/lib/auth/access-denied")
      throw new AccessDeniedError("Your access is read-only.")
    }
  }),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contractChangeProposal: {
      updateMany: vi.fn(
        async ({ where, data }: { where: Row & { contract: unknown }; data: Row }) => {
          const { contract: contractWhere, ...rest } = where
          let count = 0
          for (const p of state.proposals) {
            const contract = CONTRACTS.find((c) => c.id === p.contractId)
            if (!contract || !matches(p, rest) || !matches(contract, contractWhere)) continue
            Object.assign(p, data)
            count++
          }
          return { count }
        },
      ),
    },
  },
}))

import { withdrawChangeProposal } from "@/lib/actions/change-proposals"

const proposal = (id: string, contractId: string, vendorId = "v-a", status = "pending") => ({
  id,
  contractId,
  vendorId,
  status,
})

beforeEach(() => {
  state.caller = { vendorId: "v-a", divisionIds: undefined }
  state.canMutate = true
  state.proposals = [
    proposal("p-own", "c-own"),
    proposal("p-div2", "c-div2"),
    proposal("p-grouped", "c-grouped"),
    proposal("p-done", "c-own", "v-a", "approved"),
    proposal("p-other", "c-own", "v-b"),
  ]
})

const statusOf = (id: string) => state.proposals.find((p) => p.id === id)?.status

describe("withdrawChangeProposal", () => {
  it("withdraws the caller's pending proposal on a primary-owned contract", async () => {
    const res = await withdrawChangeProposal("p-own")
    expect(res).toEqual({ ok: true, data: { id: "p-own" } })
    expect(statusOf("p-own")).toBe("withdrawn")
  })

  it("refuses a proposal on a contract the vendor is only a grouped secondary on", async () => {
    const res = await withdrawChangeProposal("p-grouped")
    expect(res.ok).toBe(false)
    expect(statusOf("p-grouped")).toBe("pending")
  })

  it("refuses a proposal on another division's contract", async () => {
    state.caller = { vendorId: "v-a", divisionIds: ["div-1"] }
    const res = await withdrawChangeProposal("p-div2")
    expect(res.ok).toBe(false)
    expect(statusOf("p-div2")).toBe("pending")
    expect(await withdrawChangeProposal("p-own")).toEqual({ ok: true, data: { id: "p-own" } })
  })

  it("refuses a finalized proposal and another vendor's proposal with a readable message", async () => {
    const done = await withdrawChangeProposal("p-done")
    expect(done).toEqual({
      ok: false,
      error: "This proposal can no longer be withdrawn. It may have been reviewed already.",
    })
    expect((await withdrawChangeProposal("p-other")).ok).toBe(false)
    expect(statusOf("p-other")).toBe("pending")
  })

  it("returns the read-only refusal instead of throwing", async () => {
    state.canMutate = false
    const res = await withdrawChangeProposal("p-own")
    expect(res.ok).toBe(false)
    expect(statusOf("p-own")).toBe("pending")
  })
})
