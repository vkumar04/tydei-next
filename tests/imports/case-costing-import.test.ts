/**
 * End-to-end tests for the 3 case-costing CSV ingest pipelines:
 *   - ingestCaseDataCSV     (patient fields)
 *   - ingestCaseProceduresCSV (CPT codes)
 *   - ingestCaseSuppliesCSV (materials + totalSpend rollup)
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures")

// ─── In-memory DB stub ──────────────────────────────────────────

type CaseRow = { id: string; caseNumber: string; [k: string]: unknown }

const caseRows: CaseRow[] = []
const procedureCreates: Array<Record<string, unknown>> = []
const supplyCreates: Array<Record<string, unknown>> = []
const caseUpdates: Array<{ id: string; data: Record<string, unknown> }> = []

let caseIdCounter = 0

type CaseWhere = {
  id?: string | { in: string[] }
  facilityId?: string
  caseNumber?: { in: string[] }
  facilityId_caseNumber?: { facilityId: string; caseNumber: string }
}

function matchCase(r: CaseRow, where: CaseWhere): boolean {
  if (where.facilityId_caseNumber) {
    const { facilityId, caseNumber } = where.facilityId_caseNumber
    return r.facilityId === facilityId && r.caseNumber === caseNumber
  }
  if (typeof where.id === "string" && r.id !== where.id) return false
  if (typeof where.id === "object" && !where.id.in.includes(r.id)) return false
  if (where.facilityId !== undefined && r.facilityId !== where.facilityId) return false
  if (where.caseNumber && !where.caseNumber.in.includes(r.caseNumber)) return false
  return true
}

function insertCase(data: Record<string, unknown>): string {
  const id = `case-${++caseIdCounter}`
  caseRows.push({ id, caseNumber: String(data.caseNumber), ...data })
  return id
}

function applyCaseUpdate(where: CaseWhere, data: Record<string, unknown>): number {
  const rows = caseRows.filter((r) => matchCase(r, where))
  for (const row of rows) {
    caseUpdates.push({ id: row.id, data })
    Object.assign(row, data)
  }
  return rows.length
}

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findMany: vi.fn(async ({ where }: { where: CaseWhere }) =>
        caseRows
          .filter((r) => matchCase(r, where))
          .map((r) => ({
            id: r.id,
            caseNumber: r.caseNumber,
            totalReimbursement: r.totalReimbursement ?? 0,
          })),
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: insertCase(data),
      })),
      createMany: vi.fn(
        async ({
          data,
          skipDuplicates,
        }: {
          data: Record<string, unknown>[]
          skipDuplicates?: boolean
        }) => {
          let count = 0
          for (const d of data) {
            const exists = caseRows.some(
              (r) => r.facilityId === d.facilityId && r.caseNumber === d.caseNumber,
            )
            if (exists && skipDuplicates) continue
            if (exists) throw new Error("Unique constraint failed")
            insertCase(d)
            count++
          }
          return { count }
        },
      ),
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: CaseWhere
          create: Record<string, unknown>
          update: Record<string, unknown>
        }) => {
          const existing = caseRows.find((r) => matchCase(r, where))
          if (existing) {
            Object.assign(existing, update)
            return { id: existing.id }
          }
          return { id: insertCase(create) }
        },
      ),
      update: vi.fn(
        async ({ where, data }: { where: CaseWhere; data: Record<string, unknown> }) => {
          if (applyCaseUpdate(where, data) === 0) throw new Error("Record not found")
          return { id: caseRows.find((r) => matchCase(r, where))!.id }
        },
      ),
      updateMany: vi.fn(
        async ({ where, data }: { where: CaseWhere; data: Record<string, unknown> }) => ({
          count: applyCaseUpdate(where, data),
        }),
      ),
    },
    caseProcedure: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        procedureCreates.push(data)
        return { id: `proc-${procedureCreates.length}` }
      }),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        procedureCreates.push(...data)
        return { count: data.length }
      }),
      findMany: vi.fn(async ({ where }: { where: { caseId: { in: string[] } } }) =>
        procedureCreates
          .filter((p) => where.caseId.in.includes(p.caseId as string))
          .map((p) => ({ caseId: p.caseId, cptCode: p.cptCode })),
      ),
    },
    caseSupply: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        supplyCreates.push(data)
        return { id: `sup-${supplyCreates.length}` }
      }),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        supplyCreates.push(...data)
        return { count: data.length }
      }),
      findMany: vi.fn(async ({ where }: { where: { caseId: { in: string[] } } }) =>
        supplyCreates
          .filter((s) => where.caseId.in.includes(s.caseId as string))
          .map((s) => ({
            caseId: s.caseId,
            vendorItemNo: (s.vendorItemNo as string | null) ?? null,
            extendedCost: s.extendedCost,
          })),
      ),
      groupBy: vi.fn(
        async ({ where }: { where: { caseId: { in: string[] } } }) => {
          const byCase = new Map<string, number>()
          for (const s of supplyCreates) {
            const cid = s.caseId as string
            if (!where.caseId.in.includes(cid)) continue
            byCase.set(cid, (byCase.get(cid) ?? 0) + Number(s.extendedCost ?? 0))
          }
          return [...byCase.entries()].map(([caseId, sum]) => ({
            caseId,
            _sum: { extendedCost: sum },
          }))
        },
      ),
    },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => {}) }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/actions/imports/shared", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/actions/imports/shared")
  >("@/lib/actions/imports/shared")
  return {
    ...actual,
    mapColumnsWithAI: vi.fn(async () => ({})),
  }
})

import {
  ingestCaseDataCSV,
  ingestCaseProceduresCSV,
  ingestCaseSuppliesCSV,
} from "@/lib/actions/imports/case-costing-import"
import { mapColumnsWithAI } from "@/lib/actions/imports/shared"

const fixture = (name: string): string =>
  readFileSync(join(FIXTURE_DIR, name), "utf8")

beforeEach(() => {
  vi.clearAllMocks()
  caseRows.length = 0
  procedureCreates.length = 0
  supplyCreates.length = 0
  caseUpdates.length = 0
  caseIdCounter = 0
})

// ─── ingestCaseDataCSV ───────────────────────────────────────────

describe("ingestCaseDataCSV", () => {
  it("creates 3 case rows from the fixture CSV", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      surgeryDate: "Date of Surgery",
      surgeonName: "Surgeon",
      patientDob: "Date of birth",
      timeIn: "Time wheeled into OR",
      timeOut: "Time wheeled out of OR",
    })

    const csv = fixture("case-data.csv")
    const result = await ingestCaseDataCSV(csv, "cases.csv")

    expect(result.created).toBe(3)
    expect(result.updated).toBe(0)
    expect(result.failed).toBe(0)
    expect(caseRows).toHaveLength(3)
    expect(caseRows[0].caseNumber).toBe("CASE-100")
    expect(caseRows[0].surgeonName).toBe("Dr. Smith")
  })

  it("updates existing cases on re-import (idempotent)", async () => {
    // Pre-populate with an existing case
    caseRows.push({ id: "case-existing", caseNumber: "CASE-100", facilityId: "fac-test" })
    caseIdCounter = 1

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      surgeryDate: "Date of Surgery",
      surgeonName: "Surgeon",
    })

    const csv =
      "Case ID,Date of Surgery,Surgeon\n" +
      "CASE-100,03/15/2026,Dr. Newname\n" +
      "CASE-200,03/16/2026,Dr. Fresh\n"

    const result = await ingestCaseDataCSV(csv)
    expect(result.updated).toBe(1)
    expect(result.created).toBe(1)
  })

  it("rejects rows with invalid surgery date", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      surgeryDate: "Date of Surgery",
    })

    const csv =
      "Case ID,Date of Surgery\n" +
      "CASE-100,not-a-date\n" +
      "CASE-101,03/15/2026\n"

    const result = await ingestCaseDataCSV(csv)
    expect(result.created).toBe(1)
    expect(result.failed).toBe(1)
    expect(result.errors[0]).toContain("CASE-100")
  })

  it("falls back to scanning row keys for surgeon when mapper misses it", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      surgeryDate: "Date of Surgery",
      // No surgeonName mapping — should fall back to key-name scan
    })

    const csv =
      "Case ID,Date of Surgery,Attending Surgeon\n" + "CASE-100,03/15/2026,Dr. Hidden\n"

    await ingestCaseDataCSV(csv)
    expect(caseRows[0].surgeonName).toBe("Dr. Hidden")
  })

  it("returns error for empty file", async () => {
    const result = await ingestCaseDataCSV("")
    expect(result.errors).toContain("empty file")
  })
})

// ─── ingestCaseProceduresCSV ─────────────────────────────────────

describe("ingestCaseProceduresCSV", () => {
  it("creates procedures for existing cases", async () => {
    // Pre-populate parent cases
    caseRows.push(
      { id: "case-1", caseNumber: "CASE-100", facilityId: "fac-test" },
      { id: "case-2", caseNumber: "CASE-101", facilityId: "fac-test" },
      { id: "case-3", caseNumber: "CASE-102", facilityId: "fac-test" },
    )
    caseIdCounter = 3

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      cptCode: "CPT Code",
      isPrimary: "CPT Is Primary YN",
      surgeryDate: "Date of Surgery",
    })

    const csv = fixture("case-procedures.csv")
    const result = await ingestCaseProceduresCSV(csv)

    expect(result.created).toBe(4)
    expect(result.failed).toBe(0)
    expect(result.caseStubsCreated).toBe(0)
    expect(procedureCreates).toHaveLength(4)
  })

  it("creates case stub when parent case doesn't exist yet", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      cptCode: "CPT Code",
      isPrimary: "CPT Is Primary YN",
      surgeryDate: "Date of Surgery",
    })

    const csv =
      "Case ID,CPT Code,CPT Is Primary YN,Date of Surgery\n" +
      "CASE-NEW,29881,Y,03/15/2026\n"

    const result = await ingestCaseProceduresCSV(csv)
    expect(result.created).toBe(1)
    expect(result.caseStubsCreated).toBe(1)
    expect(caseRows).toHaveLength(1)
  })

  it("rejects rows missing surgery date when parent case doesn't exist", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      cptCode: "CPT Code",
    })

    const csv = "Case ID,CPT Code\nCASE-NO-DATE,29881\n"

    const result = await ingestCaseProceduresCSV(csv)
    expect(result.failed).toBe(1)
    expect(result.errors[0]).toContain("no surgery date")
  })

  it("sets Case.primaryCptCode when CPT Is Primary = Y", async () => {
    caseRows.push({ id: "case-1", caseNumber: "CASE-100", facilityId: "fac-test" })
    caseIdCounter = 1

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      cptCode: "CPT Code",
      isPrimary: "CPT Is Primary YN",
      surgeryDate: "Date of Surgery",
    })

    const csv =
      "Case ID,CPT Code,CPT Is Primary YN,Date of Surgery\n" +
      "CASE-100,29881,Y,03/15/2026\n"

    await ingestCaseProceduresCSV(csv)
    const primaryUpdate = caseUpdates.find(
      (u) => (u.data as { primaryCptCode?: string }).primaryCptCode === "29881",
    )
    expect(primaryUpdate).toBeDefined()
  })

  it("is idempotent on re-import: duplicate (caseId, cptCode) pairs are skipped (audit M13)", async () => {
    caseRows.push({ id: "case-1", caseNumber: "CASE-100", facilityId: "fac-test" })
    caseIdCounter = 1

    const mapping = {
      caseNumber: "Case ID",
      cptCode: "CPT Code",
      isPrimary: "CPT Is Primary YN",
      surgeryDate: "Date of Surgery",
    }
    const csv =
      "Case ID,CPT Code,CPT Is Primary YN,Date of Surgery\n" +
      "CASE-100,29881,Y,03/15/2026\n" +
      "CASE-100,29882,N,03/15/2026\n"

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce(mapping)
    const first = await ingestCaseProceduresCSV(csv)
    expect(first.created).toBe(2)

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce(mapping)
    const second = await ingestCaseProceduresCSV(csv)
    expect(second.created).toBe(0)
    expect(procedureCreates).toHaveLength(2)
  })
})

// ─── ingestCaseSuppliesCSV ───────────────────────────────────────

describe("ingestCaseSuppliesCSV", () => {
  it("creates supplies + rolls up totalSpend on each touched case", async () => {
    // Pre-populate parent cases
    caseRows.push(
      { id: "case-1", caseNumber: "CASE-100", facilityId: "fac-test" },
      { id: "case-2", caseNumber: "CASE-101", facilityId: "fac-test" },
      { id: "case-3", caseNumber: "CASE-102", facilityId: "fac-test" },
    )
    caseIdCounter = 3

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      vendorItemNo: "Catalog number",
      unitCost: "Unit Cost",
      usedCost: "Used Cost",
      quantity: "Quantity Used",
      manufacturer: "Manufacturer",
    })

    const csv = fixture("case-supplies.csv")
    const result = await ingestCaseSuppliesCSV(csv)

    expect(result.created).toBe(4)
    expect(result.casesTouched).toBe(3)
    expect(supplyCreates).toHaveLength(4)

    // CASE-100 has 2 supplies (125 + 88 = 213). Verify rollup.
    const case1Total = supplyCreates
      .filter((s) => s.caseId === "case-1")
      .reduce((acc, s) => acc + Number(s.extendedCost), 0)
    expect(case1Total).toBe(213)

    // Verify totalSpend update happened for each touched case
    const totalSpendUpdates = caseUpdates.filter(
      (u) => "totalSpend" in u.data,
    )
    expect(totalSpendUpdates.length).toBe(3)
    const case1Rollup = totalSpendUpdates.find((u) => u.id === "case-1")
    expect(Number(case1Rollup?.data.totalSpend)).toBe(213)
  })

  it("creates case stub with placeholder date when parent missing", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      unitCost: "Unit Cost",
      quantity: "Quantity Used",
    })

    const csv =
      "Case ID,Material Name,Unit Cost,Quantity Used\n" +
      "ORPHAN-1,Implant,100,2\n"

    const result = await ingestCaseSuppliesCSV(csv)
    expect(result.created).toBe(1)
    expect(result.casesTouched).toBe(1)
    expect(caseRows).toHaveLength(1)
  })

  it("falls back to unitCost × quantity when usedCost mapping is missing (audit H7)", async () => {
    caseRows.push({ id: "case-1", caseNumber: "CASE-100", facilityId: "fac-test" })
    caseIdCounter = 1

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      unitCost: "Unit Cost",
      quantity: "Quantity Used",
      // no "usedCost" key
    })

    const csv =
      "Case ID,Material Name,Unit Cost,Quantity Used\n" +
      "CASE-100,Item,25.00,4\n"

    await ingestCaseSuppliesCSV(csv)
    // Audit H7 fix: the legacy `usedCost || unitCost` fallback collapsed
    // unitCost×qty to a bare unitCost (extCost = 25). Provenance is now
    // tracked: no Used Cost column → line total = unit × qty = 100.
    expect(Number(supplyCreates[0].extendedCost)).toBe(100)
  })

  it("is idempotent on re-import: exact duplicate supplies are skipped (audit M13)", async () => {
    caseRows.push({ id: "case-1", caseNumber: "CASE-100", facilityId: "fac-test" })
    caseIdCounter = 1

    const mapping = {
      caseNumber: "Case ID",
      materialName: "Material Name",
      vendorItemNo: "Catalog number",
      unitCost: "Unit Cost",
      quantity: "Quantity Used",
    }
    const csv =
      "Case ID,Material Name,Catalog number,Unit Cost,Quantity Used\n" +
      "CASE-100,Implant,SKU-1,100,2\n"

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce(mapping)
    const first = await ingestCaseSuppliesCSV(csv)
    expect(first.created).toBe(1)

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce(mapping)
    const second = await ingestCaseSuppliesCSV(csv)
    expect(second.created).toBe(0)
    expect(supplyCreates).toHaveLength(1)
  })

  it("recomputes Case.margin together with totalSpend (audit M10)", async () => {
    caseRows.push({
      id: "case-1",
      caseNumber: "CASE-100",
      facilityId: "fac-test",
      totalReimbursement: 5000,
    })
    caseIdCounter = 1

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      unitCost: "Unit Cost",
      quantity: "Quantity Used",
    })

    const csv =
      "Case ID,Material Name,Unit Cost,Quantity Used\n" +
      "CASE-100,Implant,100,2\n"

    await ingestCaseSuppliesCSV(csv)
    const rollup = caseUpdates.find((u) => u.id === "case-1")
    expect(Number(rollup?.data.totalSpend)).toBe(200)
    // margin = totalReimbursement − newTotal (not a `decrement: 0` no-op)
    expect(Number(rollup?.data.margin)).toBe(4800)
  })

  it("prefers usedCost over unitCost × quantity when present", async () => {
    caseRows.push({ id: "case-1", caseNumber: "CASE-100", facilityId: "fac-test" })
    caseIdCounter = 1

    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      unitCost: "Unit Cost",
      usedCost: "Used Cost",
      quantity: "Quantity Used",
    })

    // Synthetic: usedCost ≠ unit × qty (e.g., partial usage)
    const csv =
      "Case ID,Material Name,Unit Cost,Used Cost,Quantity Used\n" +
      "CASE-100,Partial,100.00,75.00,1\n"

    await ingestCaseSuppliesCSV(csv)
    expect(Number(supplyCreates[0].extendedCost)).toBe(75)
  })

  it("skips rows missing caseNumber", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      unitCost: "Unit Cost",
    })

    const csv =
      "Case ID,Material Name,Unit Cost\n" +
      ",Item A,50\n" + // no case id
      "CASE-100,Item B,50\n"

    const result = await ingestCaseSuppliesCSV(csv)
    expect(result.created).toBe(1)
    expect(result.failed).toBe(1)
  })
})

describe("case-costing ingest batching", () => {
  it("case data: a caseNumber repeated in one file is created once then updated with the last row", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      surgeryDate: "Date of Surgery",
      surgeonName: "Surgeon",
    })
    const csv =
      "Case ID,Date of Surgery,Surgeon\n" +
      "CASE-1,03/15/2026,Dr. First\n" +
      "CASE-1,03/16/2026,Dr. Last\n"

    const result = await ingestCaseDataCSV(csv)
    expect(result).toMatchObject({ created: 1, updated: 1, failed: 0 })
    expect(caseRows).toHaveLength(1)
    expect(caseRows[0].surgeonName).toBe("Dr. Last")
  })

  it("procedures: rows before the first dated row of a new case fail, the stub takes that row's date", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      cptCode: "CPT Code",
      surgeryDate: "Date of Surgery",
    })
    const csv =
      "Case ID,CPT Code,Date of Surgery\n" +
      "CASE-9,11111,\n" +
      "CASE-9,22222,04/01/2026\n" +
      "CASE-9,33333,\n"

    const result = await ingestCaseProceduresCSV(csv)
    expect(result).toMatchObject({ created: 2, failed: 1, caseStubsCreated: 1 })
    expect(caseRows).toHaveLength(1)
    expect(procedureCreates.map((p) => p.cptCode)).toEqual(["22222", "33333"])
  })

  it("supplies: one case lookup, one supply preload and one insert regardless of row count", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      usedCost: "Used Cost",
    })
    caseRows.push({ id: "case-a", caseNumber: "A", facilityId: "fac-test" })
    const lines = Array.from({ length: 50 }, (_, i) => `${i % 2 ? "A" : "B"},Item ${i},${i + 1}`)
    const csv = "Case ID,Material Name,Used Cost\n" + lines.join("\n") + "\n"

    const { prisma } = await import("@/lib/db")
    const result = await ingestCaseSuppliesCSV(csv)
    expect(result).toMatchObject({ created: 50, failed: 0, casesTouched: 2 })
    expect(prisma.caseSupply.create).not.toHaveBeenCalled()
    expect(prisma.caseSupply.createMany).toHaveBeenCalledTimes(1)
    expect(prisma.caseSupply.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.case.createMany).toHaveBeenCalledTimes(1)
  })

  it("supplies: a failing bulk insert falls back to per-row inserts and reports only the bad rows", async () => {
    vi.mocked(mapColumnsWithAI).mockResolvedValueOnce({
      caseNumber: "Case ID",
      materialName: "Material Name",
      usedCost: "Used Cost",
    })
    caseRows.push({ id: "case-a", caseNumber: "A", facilityId: "fac-test" })
    const { prisma } = await import("@/lib/db")
    const createMany = prisma.caseSupply.createMany as unknown as ReturnType<typeof vi.fn>
    const createOne = prisma.caseSupply.create as unknown as ReturnType<typeof vi.fn>
    createMany.mockRejectedValueOnce(new Error("bulk failed"))
    createOne
      .mockImplementationOnce(async ({ data }: { data: Record<string, unknown> }) => {
        supplyCreates.push(data)
        return { id: "sup-1" }
      })
      .mockRejectedValueOnce(new Error("bad row"))

    const csv = "Case ID,Material Name,Used Cost\nA,Good,10\nA,Bad,20\n"
    const result = await ingestCaseSuppliesCSV(csv)
    expect(result.created).toBe(1)
    expect(result.failed).toBe(1)
    expect(result.errors).toEqual(["A: bad row"])
    expect(supplyCreates).toHaveLength(1)
  })
})
