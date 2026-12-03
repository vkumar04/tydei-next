import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  count: vi.fn(),
  findUniqueOrThrow: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  queryRaw: vi.fn(),
  facilityFind: vi.fn(),
  caseUpdateMany: vi.fn(),
  caseFindMany: vi.fn(),
  logAudit: vi.fn(),
}))

const order = vi.hoisted(() => ({ calls: [] as string[], inTransaction: false }))

vi.mock("@/lib/db", () => {
  const client = {
    payorContract: {
      findMany: m.findMany,
      count: m.count,
      findUniqueOrThrow: m.findUniqueOrThrow,
      create: m.create,
      update: m.update,
      delete: m.remove,
    },
    facility: { findUniqueOrThrow: m.facilityFind },
    case: { updateMany: m.caseUpdateMany, findMany: m.caseFindMany },
    $queryRaw: m.queryRaw,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      order.inTransaction = true
      try {
        return await fn(client)
      } finally {
        order.inTransaction = false
      }
    },
  }
  return { prisma: client }
})

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi.fn(async () => ({ user: { id: "admin-1" } })),
}))

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => m.logAudit(...args),
}))

import {
  assignPayorContractToFacility,
  createPayorContract,
  deletePayorContract,
  getPayorContracts,
  getPayorContractStats,
  updatePayorContract,
} from "@/lib/actions/admin/payor-contracts"

const VALID = {
  payorName: "Anthem Health Plans, Inc. dba Anthem Blue Cross and Blue Shield",
  payorType: "commercial" as const,
  facilityId: "fac-1",
  contractNumber: "ASC-2024-001",
  effectiveDate: "2024-01-01",
  expirationDate: "2025-12-31",
}

const EXISTING = {
  id: "pc-1",
  facilityId: "fac-1",
  payorName: "Aetna",
  payorType: "commercial",
  contractNumber: "A-1",
  status: "active",
  effectiveDate: new Date("2024-01-01"),
  expirationDate: new Date("2025-12-31"),
  implantPassthrough: true,
  implantMarkup: 0,
  notes: null,
  cptRates: [{ cptCode: "1", rate: 1 }],
  grouperRates: [],
}

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  m.findMany.mockResolvedValue([])
  m.count.mockResolvedValue(0)
  m.queryRaw.mockImplementation(async () => {
    order.calls.push(`lock:${order.inTransaction}`)
    return []
  })
  m.caseFindMany.mockResolvedValue([])
  m.create.mockResolvedValue({ id: "pc-new" })
  m.findUniqueOrThrow.mockResolvedValue(EXISTING)
  order.calls = []
  m.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    order.calls.push(`update:${order.inTransaction}`)
    return { ...EXISTING, ...data }
  })
  m.caseUpdateMany.mockImplementation(async () => {
    order.calls.push(`unlink:${order.inTransaction}`)
    return { count: 2 }
  })
})

describe("createPayorContract", () => {
  it("returns a readable validation error instead of throwing", async () => {
    const result = await createPayorContract({ ...VALID, effectiveDate: "not a date" })
    expect(result).toMatchObject({ ok: false })
    if (result.ok) return
    expect(result.error).toMatch(/effectiveDate: Effective date must be a valid date/)
    expect(m.create).not.toHaveBeenCalled()
  })

  it("rejects an expiration before the effective date", async () => {
    const result = await createPayorContract({
      ...VALID,
      effectiveDate: "2025-01-01",
      expirationDate: "2024-01-01",
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/expiration date is before its effective date/)
  })

  it("rejects a punctuation-only duplicate for the same facility and contract number", async () => {
    m.findMany.mockResolvedValue([
      {
        id: "pc-old",
        payorName: "Anthem Health Plans, Inc., dba Anthem Blue Cross and Blue Shield",
      },
    ])
    const result = await createPayorContract(VALID)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/already exists at this facility/)
    expect(m.findMany.mock.calls[0]![0].where).toMatchObject({
      facilityId: "fac-1",
      contractNumber: { equals: "ASC-2024-001", mode: "insensitive" },
    })
    expect(m.create).not.toHaveBeenCalled()
  })

  it("writes only whitelisted fields and audits the create", async () => {
    const result = await createPayorContract({
      ...VALID,
      ...({ id: "forged", s3Key: "fac-9/x.pdf", uploadedAt: "1999-01-01" } as object),
    })
    expect(result).toEqual({ ok: true, data: { id: "pc-new" } })
    const data = m.create.mock.calls[0]![0].data
    expect(data).not.toHaveProperty("id")
    expect(data).not.toHaveProperty("s3Key")
    expect(data).not.toHaveProperty("uploadedAt")
    expect(data.uploadedBy).toBe("admin-1")
    expect(data.multiProcedureRule).toEqual({})
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "admin-1",
        action: "payor_contract.created",
        entityId: "pc-new",
      }),
    )
  })
})

describe("updatePayorContract", () => {
  it("ignores fields the admin form may not change (no mass assignment)", async () => {
    const result = await updatePayorContract("pc-1", {
      notes: "hello",
      ...({ facilityId: "fac-other", id: "pc-2", s3Key: "k", uploadedBy: "x" } as object),
    })
    expect(result.ok).toBe(true)
    const data = m.update.mock.calls[0]![0].data
    expect(data).toEqual({ notes: "hello" })
  })

  it("a partial update never resets rates, status or implant settings to defaults", async () => {
    await updatePayorContract("pc-1", { notes: "x" })
    const data = m.update.mock.calls[0]![0].data
    expect(data).not.toHaveProperty("cptRates")
    expect(data).not.toHaveProperty("status")
    expect(data).not.toHaveProperty("implantPassthrough")
    expect(data).not.toHaveProperty("implantMarkup")
  })

  it("checks the merged term order against the stored dates", async () => {
    const result = await updatePayorContract("pc-1", { expirationDate: "2023-01-01" })
    expect(result.ok).toBe(false)
    expect(m.update).not.toHaveBeenCalled()
  })

  it("audits what changed, from and to", async () => {
    await updatePayorContract("pc-1", { status: "expired", payorName: "Aetna" })
    const call = m.logAudit.mock.calls[0]![0]
    expect(call.action).toBe("payor_contract.updated")
    expect(call.metadata.changes).toEqual({ status: { from: "active", to: "expired" } })
  })

  it("a partial update leaves the multiple-procedure rule alone", async () => {
    await updatePayorContract("pc-1", { notes: "x" })
    expect(m.update.mock.calls[0]![0].data).not.toHaveProperty("multiProcedureRule")
  })

  it("writes a multiple-procedure rule in the canonical shape and audits from the stored legacy shape", async () => {
    m.findUniqueOrThrow.mockResolvedValue({
      ...EXISTING,
      multiProcedureRule: { reductionPercent: 50, appliesTo: "secondary" },
    })
    const rule = { primaryPercent: 100, secondaryPercent: 60, additionalPercent: 25 }
    const result = await updatePayorContract("pc-1", { multiProcedureRule: rule })
    expect(result.ok).toBe(true)
    expect(m.update.mock.calls[0]![0].data).toEqual({ multiProcedureRule: rule })
    expect(m.logAudit.mock.calls[0]![0].metadata.changes).toEqual({
      multiProcedureRule: {
        from: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null },
        to: rule,
      },
    })
  })

  it("clears the rule to {} on null and rejects an out-of-range percent", async () => {
    await updatePayorContract("pc-1", { multiProcedureRule: null })
    expect(m.update.mock.calls[0]![0].data).toEqual({ multiProcedureRule: {} })
    const bad = await updatePayorContract("pc-1", {
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 101, additionalPercent: null },
    })
    expect(bad.ok).toBe(false)
    expect(m.update).toHaveBeenCalledTimes(1)
  })

  it("an edit that leaves the term and status alone reports no stranded links", async () => {
    const result = await updatePayorContract("pc-1", { notes: "x" })
    expect(result).toEqual({ ok: true, data: { id: "pc-1", strandedPayorLinks: null } })
    expect(m.caseFindMany).not.toHaveBeenCalled()
  })

  it("narrowing the term returns the unpriced linked cases left outside it, read at the contract's facility", async () => {
    m.caseFindMany.mockResolvedValue([
      { dateOfSurgery: new Date("2024-06-01") },
      { dateOfSurgery: new Date("2025-06-01") },
    ])
    const result = await updatePayorContract("pc-1", { expirationDate: "2024-12-31" })
    expect(result).toEqual({
      ok: true,
      data: { id: "pc-1", strandedPayorLinks: { outOfTerm: 1, ineligible: 0 } },
    })
    expect(m.caseFindMany.mock.calls[0]![0].where).toEqual({
      payorContractId: "pc-1",
      facilityId: "fac-1",
      totalReimbursement: { lte: 0 },
    })
    expect(m.logAudit.mock.calls[0]![0].metadata.strandedPayorLinks).toEqual({
      outOfTerm: 1,
      ineligible: 0,
    })
  })

  it("a status that stops pricing returns every linked case as ineligible", async () => {
    m.caseFindMany.mockResolvedValue([
      { dateOfSurgery: new Date("2024-06-01") },
      { dateOfSurgery: new Date("2025-06-01") },
    ])
    const result = await updatePayorContract("pc-1", { status: "terminated" })
    expect(result).toMatchObject({
      ok: true,
      data: { strandedPayorLinks: { outOfTerm: 0, ineligible: 2 } },
    })
  })

  it("locks the contract row before reading it", async () => {
    await updatePayorContract("pc-1", { notes: "x" })
    expect(order.calls).toEqual(["lock:true", "update:true"])
    expect(m.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      m.findUniqueOrThrow.mock.invocationCallOrder[0]!,
    )
  })

  it("surfaces a missing record as a SafeResult error", async () => {
    m.findUniqueOrThrow.mockRejectedValue(
      Object.assign(new Error("No record"), {
        name: "PrismaClientKnownRequestError",
        code: "P2025",
      }),
    )
    const result = await updatePayorContract("pc-x", { notes: "x" })
    expect(result).toMatchObject({ ok: false, error: "updatePayorContract failed: record not found" })
  })
})

describe("deletePayorContract / assignPayorContractToFacility", () => {
  it("deletes and audits", async () => {
    m.remove.mockResolvedValue({
      id: "pc-1",
      facilityId: "fac-1",
      payorName: "Aetna",
      contractNumber: "A-1",
    })
    expect(await deletePayorContract("pc-1")).toEqual({ ok: true, data: { id: "pc-1" } })
    expect(m.logAudit.mock.calls[0]![0].action).toBe("payor_contract.deleted")
  })

  it("clears the link and its source on every linked case before deleting, in one transaction", async () => {
    m.remove.mockImplementation(async () => {
      order.calls.push(`delete:${order.inTransaction}`)
      return { id: "pc-1", facilityId: "fac-1", payorName: "Aetna", contractNumber: "A-1" }
    })
    await deletePayorContract("pc-1")
    expect(m.caseUpdateMany).toHaveBeenCalledWith({
      where: { payorContractId: "pc-1" },
      data: { payorContractId: null, payorLinkSource: null },
    })
    expect(order.calls).toEqual(["lock:true", "unlink:true", "delete:true"])
  })

  it("moving a contract clears the links from the old facility's cases in the same transaction", async () => {
    m.facilityFind.mockResolvedValue({ id: "fac-2" })
    await assignPayorContractToFacility("pc-1", "fac-2")
    expect(m.caseUpdateMany).toHaveBeenCalledWith({
      where: { payorContractId: "pc-1", facilityId: "fac-1" },
      data: { payorContractId: null, payorLinkSource: null },
    })
    expect(order.calls).toEqual(["lock:true", "unlink:true", "update:true"])
    expect(m.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      m.findUniqueOrThrow.mock.invocationCallOrder[0]!,
    )
  })

  it("a refused move leaves the links alone", async () => {
    m.facilityFind.mockResolvedValue({ id: "fac-2" })
    m.findMany.mockResolvedValue([{ id: "pc-9", payorName: "AETNA." }])
    await assignPayorContractToFacility("pc-1", "fac-2")
    expect(m.caseUpdateMany).not.toHaveBeenCalled()
  })

  it("re-assigning a contract to its own facility keeps its links", async () => {
    m.facilityFind.mockResolvedValue({ id: "fac-1" })
    const result = await assignPayorContractToFacility("pc-1", "fac-1")
    expect(result.ok).toBe(true)
    expect(m.caseUpdateMany).not.toHaveBeenCalled()
  })

  it("refuses to move a contract onto a facility that already has its canonical twin", async () => {
    m.facilityFind.mockResolvedValue({ id: "fac-2" })
    m.findMany.mockResolvedValue([{ id: "pc-9", payorName: "AETNA." }])
    const result = await assignPayorContractToFacility("pc-1", "fac-2")
    expect(result.ok).toBe(false)
    expect(m.update).not.toHaveBeenCalled()
  })

  it("moves and audits the facility change", async () => {
    m.facilityFind.mockResolvedValue({ id: "fac-2" })
    const result = await assignPayorContractToFacility("pc-1", "fac-2")
    expect(result.ok).toBe(true)
    expect(m.update.mock.calls[0]![0].data).toEqual({ facilityId: "fac-2" })
    expect(m.logAudit.mock.calls[0]![0].metadata.changes).toEqual({
      facilityId: { from: "fac-1", to: "fac-2" },
    })
  })
})

describe("getPayorContracts", () => {
  it("clamps the page size to 200 and never selects the rate JSON", async () => {
    await getPayorContracts({ pageSize: 5000 })
    const args = m.findMany.mock.calls[0]![0]
    expect(args.take).toBe(200)
    expect(args.select).not.toHaveProperty("cptRates")
    expect(args.select).not.toHaveProperty("grouperRates")
  })

  it("reports a date-derived status and a rate count per row", async () => {
    m.findMany.mockResolvedValue([
      {
        ...EXISTING,
        effectiveDate: new Date("2020-01-01"),
        expirationDate: new Date("2021-01-01"),
        uploadedAt: new Date("2020-01-01"),
        facility: { name: "Lighthouse Surgical Center" },
      },
    ])
    m.count.mockResolvedValue(1)
    m.queryRaw.mockResolvedValue([{ id: "pc-1", cpt: 252, grouper: 3 }])
    const result = await getPayorContracts({})
    expect(result.contracts[0]).toMatchObject({
      status: "expired",
      storedStatus: "active",
      cptRateCount: 252,
      grouperRateCount: 3,
    })
    expect(result.contracts[0]).not.toHaveProperty("cptRates")
  })

  it("filters a status by dates, not the stored string", async () => {
    await getPayorContracts({ status: "active" })
    const where = m.findMany.mock.calls[0]![0].where
    expect(JSON.stringify(where)).toMatch(/expirationDate/)
  })
})

describe("getPayorContractStats", () => {
  it("counts active by dates and payors by canonical name over the whole scope", async () => {
    m.count.mockResolvedValueOnce(5).mockResolvedValueOnce(3)
    m.queryRaw.mockResolvedValue([{ n: BigInt(336) }])
    m.findMany.mockResolvedValue([
      { payorName: "Anthem Health Plans, Inc. dba Anthem Blue Cross and Blue Shield" },
      { payorName: "Anthem Health Plans, Inc., dba Anthem Blue Cross and Blue Shield" },
    ])
    const stats = await getPayorContractStats()
    expect(stats).toMatchObject({ total: 5, active: 3, cptRateCount: 336, payorCount: 1 })
    const activeWhere = m.count.mock.calls[1]![0].where
    expect(JSON.stringify(activeWhere)).toMatch(/"status":"active"/)
    expect(JSON.stringify(activeWhere)).toMatch(/expirationDate/)
    expect(JSON.stringify(activeWhere)).toMatch(/effectiveDate/)
    expect(m.findMany.mock.calls[0]![0].take).toBeUndefined()
  })
})
