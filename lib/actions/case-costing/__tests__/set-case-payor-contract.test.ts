import { describe, it, expect, vi, beforeEach } from "vitest"

type CaseRow = {
  id: string
  facilityId: string
  dateOfSurgery: Date
  payorContractId: string | null
  payorLinkSource: string | null
}
type ContractRow = {
  id: string
  facilityId: string
  status: string
  effectiveDate: Date
  expirationDate: Date
}

const TERM = {
  status: "active",
  effectiveDate: new Date("2025-01-01"),
  expirationDate: new Date("2025-12-31"),
}
const SURGERY = new Date("2025-06-15")

const state = vi.hoisted(() => ({
  cases: [] as CaseRow[],
  contracts: [] as ContractRow[],
  facilityId: "fac-1",
  canMutate: true,
  inTransaction: false,
  writesOutsideTransaction: 0,
  events: [] as string[],
  onLock: null as (() => void) | null,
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
        state.events.push("case.read")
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
      findFirst: async ({
        where,
      }: {
        where: { id: string; facilityId: string; status: { in: string[] } }
      }) => {
        state.events.push("contract.read")
        return (
          state.contracts.find(
            (c) =>
              c.id === where.id &&
              c.facilityId === where.facilityId &&
              where.status.in.includes(c.status),
          ) ?? null
        )
      },
    },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      state.events.push(
        `lock:${state.inTransaction}:${strings.join("?").replace(/\s+/g, " ")}:${values.join(",")}`,
      )
      state.onLock?.()
      return []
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

async function link(caseId: string, payorContractId: string | null) {
  const result = await setCasePayorContract(caseId, payorContractId)
  if (!result.ok) throw new Error(result.error)
  return result.data
}

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  state.facilityId = "fac-1"
  state.canMutate = true
  state.inTransaction = false
  state.writesOutsideTransaction = 0
  state.events = []
  state.onLock = null
  state.cases = [
    { id: "case-1", facilityId: "fac-1", dateOfSurgery: SURGERY, payorContractId: null, payorLinkSource: null },
    { id: "case-linked", facilityId: "fac-1", dateOfSurgery: SURGERY, payorContractId: "pc-1", payorLinkSource: "import" },
    { id: "case-other", facilityId: "fac-2", dateOfSurgery: SURGERY, payorContractId: null, payorLinkSource: null },
    { id: "case-early", facilityId: "fac-1", dateOfSurgery: new Date("2024-12-31"), payorContractId: null, payorLinkSource: null },
    { id: "case-late", facilityId: "fac-1", dateOfSurgery: new Date("2026-01-01"), payorContractId: "pc-1", payorLinkSource: "import" },
    { id: "case-first-day", facilityId: "fac-1", dateOfSurgery: new Date("2025-01-01"), payorContractId: null, payorLinkSource: null },
    { id: "case-last-day", facilityId: "fac-1", dateOfSurgery: new Date("2025-12-31"), payorContractId: null, payorLinkSource: null },
  ]
  state.contracts = [
    { id: "pc-1", facilityId: "fac-1", ...TERM },
    { id: "pc-2", facilityId: "fac-1", ...TERM },
    { id: "pc-expired", facilityId: "fac-1", ...TERM, status: "expired" },
    { id: "pc-pending", facilityId: "fac-1", ...TERM, status: "pending" },
    { id: "pc-draft", facilityId: "fac-1", ...TERM, status: "draft" },
    { id: "pc-other", facilityId: "fac-2", ...TERM },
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
    const result = await link("case-1", "pc-2")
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

  it("locks the contract row inside the caller's facility before it reads the case or the contract", async () => {
    await link("case-1", "pc-2")
    expect(state.events).toEqual([
      'lock:true:SELECT id FROM payor_contract WHERE id = ? AND "facilityId" = ? FOR UPDATE:pc-2,fac-1',
      "case.read",
      "contract.read",
    ])
  })

  it("clearing a link takes no contract lock", async () => {
    await link("case-linked", null)
    expect(state.events).toEqual(["case.read"])
  })

  it("a reassign that commits while the link waits for the lock is seen, so no cross-facility link is written", async () => {
    state.onLock = () => {
      state.contracts.find((c) => c.id === "pc-2")!.facilityId = "fac-2"
    }
    await expect(link("case-1", "pc-2")).rejects.toThrow(
      /payor contract not found or not rate-eligible/,
    )
    expect(m.update).not.toHaveBeenCalled()
    expect(caseById("case-1")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("replaces an imported link and records the previous one in the audit log", async () => {
    await link("case-linked", "pc-2")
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
    const result = await link("case-linked", null)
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
    await link("case-1", "pc-1")
    expect(m.revalidatePath).toHaveBeenCalledWith("/dashboard/case-costing")
  })

  it("refuses a case that belongs to another facility", async () => {
    await expect(link("case-other", "pc-1")).rejects.toThrow(/case not found/)
    await expect(link("case-other", null)).rejects.toThrow(/case not found/)
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
    expect(m.revalidatePath).not.toHaveBeenCalled()
    expect(caseById("case-other")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("refuses a payor contract that belongs to another facility", async () => {
    await expect(link("case-1", "pc-other")).rejects.toThrow(
      /payor contract not found or not rate-eligible/,
    )
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
    expect(caseById("case-1")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("the other facility's user cannot reach this facility's case or contract", async () => {
    state.facilityId = "fac-2"
    await expect(link("case-1", "pc-other")).rejects.toThrow(/case not found/)
    await expect(link("case-other", "pc-1")).rejects.toThrow(
      /payor contract not found or not rate-eligible/,
    )
    expect(m.update).not.toHaveBeenCalled()
    await link("case-other", "pc-other")
    expect(caseById("case-other")).toMatchObject({
      payorContractId: "pc-other",
      payorLinkSource: "manual",
    })
  })

  it("refuses a pending or draft contract, which would not price the case", async () => {
    for (const id of ["pc-pending", "pc-draft"]) {
      await expect(link("case-1", id)).rejects.toThrow(
        /not rate-eligible\. Only active and expired contracts price cases/,
      )
    }
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
    expect(caseById("case-1")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("accepts an expired contract whose term covers the surgery date", async () => {
    await link("case-1", "pc-expired")
    expect(caseById("case-1")).toMatchObject({
      payorContractId: "pc-expired",
      payorLinkSource: "manual",
    })
  })

  it("refuses a surgery date before the contract's term", async () => {
    await expect(link("case-early", "pc-1")).rejects.toThrow(
      "Could not link the case: its surgery date 2024-12-31 is outside the contract's term (2025-01-01 to 2025-12-31).",
    )
    expect(m.update).not.toHaveBeenCalled()
    expect(caseById("case-early")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("refuses a surgery date after the contract's term and keeps the existing link", async () => {
    await expect(link("case-late", "pc-2")).rejects.toThrow(
      /surgery date 2026-01-01 is outside the contract's term/,
    )
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
    expect(caseById("case-late")).toMatchObject({
      payorContractId: "pc-1",
      payorLinkSource: "import",
    })
  })

  it("accepts the first and the last day of the term", async () => {
    await link("case-first-day", "pc-1")
    await link("case-last-day", "pc-1")
    expect(caseById("case-first-day").payorContractId).toBe("pc-1")
    expect(caseById("case-last-day").payorContractId).toBe("pc-1")
  })

  it("clearing never checks the term", async () => {
    await link("case-late", null)
    expect(caseById("case-late")).toMatchObject({ payorContractId: null, payorLinkSource: null })
  })

  it("refuses an unknown contract id", async () => {
    await expect(link("case-1", "pc-missing")).rejects.toThrow(
      /payor contract not found or not rate-eligible/,
    )
  })

  it("blocks the read-only tier before reading anything", async () => {
    state.canMutate = false
    await expect(link("case-1", "pc-1")).rejects.toThrow(/read-only/)
    expect(m.update).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
  })

  it("rejects an empty id instead of treating it as a clear", async () => {
    await expect(link("case-1", "")).rejects.toThrow()
    await expect(link("", "pc-1")).rejects.toThrow()
    expect(m.update).not.toHaveBeenCalled()
  })

  it("returns the refusal as a readable failure instead of throwing", async () => {
    const result = await setCasePayorContract("case-early", "pc-1")
    expect(result).toEqual({
      ok: false,
      error:
        "Could not link the case: its surgery date 2024-12-31 is outside the contract's term (2025-01-01 to 2025-12-31).",
    })
  })
})
