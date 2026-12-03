import { describe, it, expect, vi, beforeEach } from "vitest"

type CaseRow = {
  id: string
  facilityId: string
  payorContractId: string | null
  payorLinkSource: string | null
}
type ContractRow = { id: string; facilityId: string }

const state = vi.hoisted(() => ({
  cases: [] as CaseRow[],
  contracts: [] as ContractRow[],
  facilityId: "fac-1",
  canMutate: true,
  inTransaction: false,
  writesOutsideTransaction: 0,
}))

const m = vi.hoisted(() => ({
  logAudit: vi.fn(),
  revalidatePath: vi.fn(),
  requireFacility: vi.fn(),
  requireCanMutate: vi.fn(),
  update: vi.fn(),
}))

vi.mock("@/lib/db", () => {
  const client = {
    case: {
      findFirst: async ({ where }: { where: { id: string; facilityId: string } }) => {
        const row = state.cases.find(
          (c) => c.id === where.id && c.facilityId === where.facilityId,
        )
        return row ? { ...row } : null
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string; facilityId: string }
        data: { payorContractId: string | null; payorLinkSource: string | null }
      }) => {
        if (!state.inTransaction) state.writesOutsideTransaction++
        m.update({ where, data })
        const row = state.cases.find(
          (c) => c.id === where.id && c.facilityId === where.facilityId,
        )
        if (!row) throw new Error("Record to update not found")
        Object.assign(row, data)
        return { id: row.id }
      },
    },
    payorContract: {
      findFirst: async ({ where }: { where: { id: string; facilityId: string } }) =>
        state.contracts.find(
          (c) => c.id === where.id && c.facilityId === where.facilityId,
        ) ?? null,
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      state.inTransaction = true
      try {
        return await fn(client)
      } finally {
        state.inTransaction = false
      }
    },
  }
  return { prisma: client }
})
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: (...args: unknown[]) => m.requireFacility(...args),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: (...args: unknown[]) => m.requireCanMutate(...args),
}))
vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => m.logAudit(...args),
}))
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => m.revalidatePath(...args),
}))

import { setCasePayorContract } from "@/lib/actions/case-costing/payor-link"

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  state.facilityId = "fac-1"
  state.canMutate = true
  state.inTransaction = false
  state.writesOutsideTransaction = 0
  state.cases = [
    { id: "case-1", facilityId: "fac-1", payorContractId: null, payorLinkSource: null },
    { id: "case-linked", facilityId: "fac-1", payorContractId: "pc-1", payorLinkSource: "import" },
    { id: "case-other", facilityId: "fac-2", payorContractId: null, payorLinkSource: null },
  ]
  state.contracts = [
    { id: "pc-1", facilityId: "fac-1" },
    { id: "pc-2", facilityId: "fac-1" },
    { id: "pc-other", facilityId: "fac-2" },
  ]
  m.requireFacility.mockImplementation(async () => ({
    facility: { id: state.facilityId },
    user: { id: "user-1" },
  }))
  m.requireCanMutate.mockImplementation(async () => {
    if (!state.canMutate) throw new Error("Your access is read-only")
    return { tier: "admin", side: "facility" }
  })
})

const caseById = (id: string) => state.cases.find((c) => c.id === id)!

describe("setCasePayorContract", () => {
  it("links a case to a contract of the same facility and marks it manual", async () => {
    const result = await setCasePayorContract("case-1", "pc-2")
    expect(result).toEqual({
      caseId: "case-1",
      payorContractId: "pc-2",
      payorLinkSource: "manual",
    })
    expect(caseById("case-1")).toMatchObject({
      payorContractId: "pc-2",
      payorLinkSource: "manual",
    })
    expect(m.update).toHaveBeenCalledWith({
      where: { id: "case-1", facilityId: "fac-1" },
      data: { payorContractId: "pc-2", payorLinkSource: "manual" },
    })
    expect(state.writesOutsideTransaction).toBe(0)
  })

  it("replaces an imported link and records the previous one in the audit log", async () => {
    await setCasePayorContract("case-linked", "pc-2")
    expect(caseById("case-linked")).toMatchObject({
      payorContractId: "pc-2",
      payorLinkSource: "manual",
    })
    expect(m.logAudit).toHaveBeenCalledWith({
      userId: "user-1",
      action: "case.payor_contract_linked",
      entityType: "case",
      entityId: "case-linked",
      metadata: {
        payorContractId: "pc-2",
        previousPayorContractId: "pc-1",
        previousPayorLinkSource: "import",
      },
    })
  })

  it("clearing the link nulls the source as well", async () => {
    const result = await setCasePayorContract("case-linked", null)
    expect(result).toEqual({
      caseId: "case-linked",
      payorContractId: null,
      payorLinkSource: null,
    })
    expect(caseById("case-linked")).toMatchObject({
      payorContractId: null,
      payorLinkSource: null,
    })
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "case.payor_contract_unlinked" }),
    )
  })

  it("revalidates the case-costing dashboard", async () => {
    await setCasePayorContract("case-1", "pc-1")
    expect(m.revalidatePath).toHaveBeenCalledWith("/dashboard/case-costing")
  })

  it("refuses a case that belongs to another facility", async () => {
    await expect(setCasePayorContract("case-other", "pc-1")).rejects.toThrow(/case not found/)
    await expect(setCasePayorContract("case-other", null)).rejects.toThrow(/case not found/)
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
    expect(m.revalidatePath).not.toHaveBeenCalled()
    expect(caseById("case-other")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("refuses a payor contract that belongs to another facility", async () => {
    await expect(setCasePayorContract("case-1", "pc-other")).rejects.toThrow(
      /payor contract not found/,
    )
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
    expect(caseById("case-1")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("the other facility's user cannot reach this facility's case or contract", async () => {
    state.facilityId = "fac-2"
    await expect(setCasePayorContract("case-1", "pc-other")).rejects.toThrow(/case not found/)
    await expect(setCasePayorContract("case-other", "pc-1")).rejects.toThrow(
      /payor contract not found/,
    )
    expect(m.update).not.toHaveBeenCalled()
    await setCasePayorContract("case-other", "pc-other")
    expect(caseById("case-other")).toMatchObject({
      payorContractId: "pc-other",
      payorLinkSource: "manual",
    })
  })

  it("refuses an unknown contract id", async () => {
    await expect(setCasePayorContract("case-1", "pc-missing")).rejects.toThrow(
      /payor contract not found/,
    )
  })

  it("blocks the read-only tier before reading anything", async () => {
    state.canMutate = false
    await expect(setCasePayorContract("case-1", "pc-1")).rejects.toThrow(/read-only/)
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
  })

  it("rejects an empty id instead of treating it as a clear", async () => {
    await expect(setCasePayorContract("case-1", "")).rejects.toThrow()
    await expect(setCasePayorContract("", "pc-1")).rejects.toThrow()
    expect(m.update).not.toHaveBeenCalled()
  })
})
