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
