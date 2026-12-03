import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  findUniqueOrThrow: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  queryRaw: vi.fn(),
  caseFindMany: vi.fn(),
  logAudit: vi.fn(),
}))

const EXISTING = {
  id: "pc-1",
  facilityId: "fac-1",
  payorName: "Aetna",
  contractNumber: "A-1",
  status: "active",
  effectiveDate: new Date("2024-01-01"),
  expirationDate: new Date("2025-12-31"),
}

vi.mock("@/lib/db", () => {
  const client = {
    payorContract: {
      findMany: m.findMany,
      findFirst: m.findFirst,
      findUniqueOrThrow: m.findUniqueOrThrow,
      create: m.create,
      update: m.update,
    },
    case: { findMany: m.caseFindMany },
    $queryRaw: m.queryRaw,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  }
  return { prisma: client }
})
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn() }))
vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => m.logAudit(...args),
}))
vi.mock("@/lib/storage", () => ({ deleteFile: vi.fn() }))

import {
  createFacilityPayorContract,
  importPayorContractRates,
  updateFacilityPayorContract,
} from "@/lib/actions/facility-payor-contracts"

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  m.findMany.mockResolvedValue([])
  m.queryRaw.mockResolvedValue([])
  m.create.mockResolvedValue({ id: "pc-new" })
  m.findUniqueOrThrow.mockResolvedValue(EXISTING)
  m.caseFindMany.mockResolvedValue([])
  m.update.mockImplementation(async ({ data }: { data: object }) => ({ ...EXISTING, ...data }))
})

describe("createFacilityPayorContract", () => {
  it("rejects a canonical duplicate in the caller's own facility", async () => {
    m.findMany.mockResolvedValue([{ id: "pc-old", payorName: "aetna" }])
    await expect(
      createFacilityPayorContract({
        payorName: "AETNA.",
        payorType: "commercial",
        facilityId: "fac-other",
        contractNumber: "a-1",
        effectiveDate: "2024-01-01",
        expirationDate: "2025-01-01",
      }),
    ).rejects.toThrow(/already exists at this facility/)
    expect(m.findMany.mock.calls[0]![0].where.facilityId).toBe("fac-1")
    expect(m.create).not.toHaveBeenCalled()
  })

  const base = {
    payorName: "Aetna",
    payorType: "commercial" as const,
    facilityId: "fac-1",
    contractNumber: "A-2",
    effectiveDate: "2024-01-01",
    expirationDate: "2025-01-01",
  }

  it("stores the multiple-procedure rule in the one canonical shape", async () => {
    await createFacilityPayorContract({
      ...base,
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null },
    })
    expect(m.create.mock.calls[0]![0].data.multiProcedureRule).toEqual({
      primaryPercent: 100,
      secondaryPercent: 50,
      additionalPercent: null,
    })
  })

  it("stores {} when no rule is given", async () => {
    await createFacilityPayorContract(base)
    expect(m.create.mock.calls[0]![0].data.multiProcedureRule).toEqual({})
  })

  it("rejects an out-of-range rule before writing", async () => {
    await expect(
      createFacilityPayorContract({
        ...base,
        multiProcedureRule: { primaryPercent: 100, secondaryPercent: 150, additionalPercent: null },
      }),
    ).rejects.toThrow()
    expect(m.create).not.toHaveBeenCalled()
  })
})

describe("updateFacilityPayorContract", () => {
  it("a notes-only edit does not wipe the stored rates or reset status", async () => {
    await updateFacilityPayorContract("pc-1", { notes: "renegotiating" })
    const args = m.update.mock.calls[0]![0]
    expect(args.data).toEqual({ notes: "renegotiating" })
    expect(args.where).toEqual({ id: "pc-1", facilityId: "fac-1" })
  })

  it("a rule-only edit writes just the rule, and null clears it to {}", async () => {
    await updateFacilityPayorContract("pc-1", {
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 },
    })
    expect(m.update.mock.calls[0]![0].data).toEqual({
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 },
    })
    expect(m.update.mock.calls[0]![0].where).toEqual({ id: "pc-1", facilityId: "fac-1" })
    await updateFacilityPayorContract("pc-1", { multiProcedureRule: null })
    expect(m.update.mock.calls[1]![0].data).toEqual({ multiProcedureRule: {} })
  })

  it("audits the rule change from the stored rule to the new one", async () => {
    m.findUniqueOrThrow.mockResolvedValue({
      id: "pc-1",
      payorName: "Aetna",
      contractNumber: "A-1",
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2025-12-31"),
      multiProcedureRule: { reductionPercent: 50, appliesTo: "secondary" },
    })
    await updateFacilityPayorContract("pc-1", {
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 60, additionalPercent: null },
    })
    expect(m.logAudit.mock.calls[0]![0].metadata.multiProcedureRule).toEqual({
      from: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null },
      to: { primaryPercent: 100, secondaryPercent: 60, additionalPercent: null },
    })
    await updateFacilityPayorContract("pc-1", { multiProcedureRule: null })
    expect(m.logAudit.mock.calls[1]![0].metadata.multiProcedureRule.to).toBeNull()
    await updateFacilityPayorContract("pc-1", { notes: "x" })
    expect(m.logAudit.mock.calls[2]![0].metadata).not.toHaveProperty("multiProcedureRule")
  })

  it("rejects a rule that pays nothing for the primary procedure", async () => {
    await expect(
      updateFacilityPayorContract("pc-1", {
        multiProcedureRule: { primaryPercent: 0, secondaryPercent: 0, additionalPercent: null },
      }),
    ).rejects.toThrow(/Primary percent must be above 0/)
    expect(m.update).not.toHaveBeenCalled()
  })

  it("scopes the read to the caller's facility", async () => {
    await updateFacilityPayorContract("pc-1", { notes: "x" })
    expect(m.findUniqueOrThrow.mock.calls[0]![0].where).toEqual({
      id: "pc-1",
      facilityId: "fac-1",
    })
  })
})

describe("updateFacilityPayorContract warns about links the edit strands", () => {
  const linked = [
    { dateOfSurgery: new Date("2024-03-01") },
    { dateOfSurgery: new Date("2025-03-01") },
    { dateOfSurgery: new Date("2025-12-31") },
  ]

  it("locks the contract row inside the caller's facility before reading it", async () => {
    await updateFacilityPayorContract("pc-1", { notes: "x" })
    const [strings, ...values] = m.queryRaw.mock.calls[0]!
    expect((strings as string[]).join("?")).toMatch(/FROM payor_contract WHERE id = \? AND "facilityId" = \? FOR UPDATE/)
    expect(values).toEqual(["pc-1", "fac-1"])
    expect(m.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      m.findUniqueOrThrow.mock.invocationCallOrder[0]!,
    )
  })

  it("an edit that leaves the term and status alone does not count links", async () => {
    const result = await updateFacilityPayorContract("pc-1", { notes: "x", payorName: "Aetna Inc" })
    expect(m.caseFindMany).not.toHaveBeenCalled()
    expect(result.strandedPayorLinks).toBeNull()
  })

  it("narrowing the term counts the unpriced linked cases now outside it", async () => {
    m.caseFindMany.mockResolvedValue(linked)
    const result = await updateFacilityPayorContract("pc-1", { expirationDate: "2024-12-31" })
    expect(m.caseFindMany.mock.calls[0]![0]).toEqual({
      where: {
        payorContractId: "pc-1",
        facilityId: "fac-1",
        totalReimbursement: { lte: 0 },
      },
      select: { dateOfSurgery: true },
    })
    expect(result.strandedPayorLinks).toEqual({ outOfTerm: 2, ineligible: 0 })
    expect(m.logAudit.mock.calls[0]![0].metadata.strandedPayorLinks).toEqual({
      outOfTerm: 2,
      ineligible: 0,
    })
  })

  it("a term that still covers every linked case returns no warning", async () => {
    m.caseFindMany.mockResolvedValue(linked)
    const result = await updateFacilityPayorContract("pc-1", { effectiveDate: "2024-02-01" })
    expect(result.strandedPayorLinks).toBeNull()
  })

  it("a status that is not rate-eligible strands every linked case", async () => {
    m.caseFindMany.mockResolvedValue(linked)
    const result = await updateFacilityPayorContract("pc-1", { status: "pending" })
    expect(result.strandedPayorLinks).toEqual({ outOfTerm: 0, ineligible: 3 })
  })

  it("active to expired keeps the links pricing", async () => {
    m.caseFindMany.mockResolvedValue(linked)
    const result = await updateFacilityPayorContract("pc-1", { status: "expired" })
    expect(result.strandedPayorLinks).toBeNull()
  })
})

describe("importPayorContractRates", () => {
  it("merges atomically inside the caller's facility, keeping multi-year rates", async () => {
    m.findFirst.mockResolvedValue({
      id: "pc-1",
      facilityId: "fac-1",
      cptRates: [{ cptCode: "22552", rate: 100, effectiveDate: "2023-06-01" }],
    })
    const result = await importPayorContractRates("pc-1", [
      { cptCode: "22552", rate: 110, effectiveDate: "2024-06-01" } as never,
    ])
    expect(m.queryRaw).toHaveBeenCalled()
    expect(m.findFirst.mock.calls[0]![0].where).toEqual({ id: "pc-1", facilityId: "fac-1" })
    expect(m.update.mock.calls[0]![0].data.cptRates).toHaveLength(2)
    expect(result).toEqual({ imported: 1, total: 2 })
  })

  it("refuses another facility's contract", async () => {
    m.findFirst.mockResolvedValue(null)
    await expect(
      importPayorContractRates("pc-foreign", [{ cptCode: "1", rate: 1 }]),
    ).rejects.toThrow(/not found/)
    expect(m.update).not.toHaveBeenCalled()
  })
})
