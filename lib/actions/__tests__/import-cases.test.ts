import { beforeEach, describe, expect, it, vi } from "vitest"

const { caseCreateManyMock, caseFindManyMock } = vi.hoisted(() => ({
  caseCreateManyMock: vi.fn(),
  caseFindManyMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    case: { createMany: caseCreateManyMock, findMany: caseFindManyMock },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn(async () => undefined),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }))

import { importCases } from "@/lib/actions/cases"

type CreatedCase = { caseNumber: string; payorClass: string | null }

function createdRows(): CreatedCase[] {
  return caseCreateManyMock.mock.calls.flatMap(
    (call) => (call[0] as { data: CreatedCase[] }).data,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  caseCreateManyMock.mockImplementation(async ({ data }: { data: unknown[] }) => ({
    count: data.length,
  }))
  caseFindManyMock.mockResolvedValue([])
})

describe("importCases payor handling", () => {
  it("leaves payorClass null when the upload has no payor column", async () => {
    await importCases({
      cases: [
        { caseNumber: "C-1", dateOfSurgery: "2026-11-01", totalSpend: 100 },
        { caseNumber: "C-2", dateOfSurgery: "2026-11-02", totalSpend: 200 },
        { caseNumber: "C-3", dateOfSurgery: "2026-11-03", totalSpend: 300 },
      ],
    })

    const rows = createdRows()
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(row.payorClass).toBeNull()
  })

  it("keeps the payors the file supplies and never fills the blanks", async () => {
    await importCases({
      cases: [
        { caseNumber: "C-1", dateOfSurgery: "2026-11-01", totalSpend: 100, payorClass: " Medicare " },
        { caseNumber: "C-2", dateOfSurgery: "2026-11-02", totalSpend: 200, payorClass: "" },
        { caseNumber: "C-3", dateOfSurgery: "2026-11-03", totalSpend: 300 },
      ],
    })

    const byCase = new Map(createdRows().map((r) => [r.caseNumber, r.payorClass]))
    expect(byCase.get("C-1")).toBe("Medicare")
    expect(byCase.get("C-2")).toBeNull()
    expect(byCase.get("C-3")).toBeNull()
  })
})

describe("importCases surgery dates", () => {
  it("keeps the real dates of an old upload and returns a warning", async () => {
    const result = await importCases({
      cases: [
        { caseNumber: "C-1", dateOfSurgery: "2022-03-04", totalSpend: 100 },
        { caseNumber: "C-2", dateOfSurgery: "01/15/2023", totalSpend: 200 },
      ],
    })

    const rows = caseCreateManyMock.mock.calls.flatMap(
      (call) => (call[0] as { data: { caseNumber: string; dateOfSurgery: Date }[] }).data,
    )
    const byCase = new Map(rows.map((r) => [r.caseNumber, r.dateOfSurgery.toISOString()]))
    expect(byCase.get("C-1")).toBe("2022-03-04T00:00:00.000Z")
    expect(byCase.get("C-2")).toBe("2023-01-15T00:00:00.000Z")
    expect(result.dateWarning).toMatch(/^2 of 2 cases are dated more than 12 months ago \(oldest 2022-03-04\)/)
  })

  it("returns no warning when every case is recent", async () => {
    const recent = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)
    const result = await importCases({
      cases: [{ caseNumber: "C-1", dateOfSurgery: recent, totalSpend: 100 }],
    })
    expect(result.dateWarning).toBeNull()
  })
})
