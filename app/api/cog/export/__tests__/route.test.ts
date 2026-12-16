import { describe, expect, it, vi, beforeEach } from "vitest"

const { findMany, count, findMember } = vi.hoisted(() => ({
  findMany: vi.fn(),
  count: vi.fn(),
  findMember: vi.fn(),
}))

vi.mock("next/headers", () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))
vi.mock("@/lib/auth/active-session", () => ({
  getActiveSession: vi.fn().mockResolvedValue({ user: { id: "u-1" } }),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    member: { findFirst: findMember },
    cOGRecord: { findMany, count },
  },
}))

import { GET } from "@/app/api/cog/export/route"

const record = {
  poNumber: "-PO",
  transactionDate: new Date("2026-06-01T00:00:00Z"),
  inventoryNumber: "INV-1",
  inventoryDescription: "Screw, 4mm",
  vendor: { name: "Arthrex" },
  vendorName: "Arthrex",
  vendorItemNo: "=SKU",
  manufacturerNo: null,
  quantity: 2,
  unitCost: { toString: () => "12.5" },
  extendedPrice: { toString: () => "25" },
  contractPrice: { toString: () => "10" },
  savingsAmount: { toString: () => "-5" },
  variancePercent: { toString: () => "-25.5" },
  matchStatus: "price_variance",
  isOnContract: false,
  uomMismatch: false,
  savingsSuppressedReason: null,
  category: "Sports Medicine",
  notes: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  findMember.mockResolvedValue({ organization: { facility: { id: "fac-1" } } })
  findMany.mockResolvedValue([record])
  count.mockResolvedValue(1)
})

describe("GET /api/cog/export", () => {
  it("writes negative savings and variance as plain numbers", async () => {
    const res = await GET(new Request("http://localhost/api/cog/export"))
    const [, line] = (await res.text()).split("\n")
    const cells = line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    expect(cells[11]).toBe('"-5"')
    expect(cells[12]).toBe('"-25.5"')
  })

  it("still neutralizes text cells that start with a formula character", async () => {
    const res = await GET(new Request("http://localhost/api/cog/export"))
    const [, line] = (await res.text()).split("\n")
    const cells = line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    expect(cells[0]).toBe(`"'-PO"`)
    expect(cells[5]).toBe(`"'=SKU"`)
    expect(cells[3]).toBe('"Screw, 4mm"')
  })
})
