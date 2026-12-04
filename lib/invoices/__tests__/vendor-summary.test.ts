import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { matchesWhere } from "@/tests/helpers/match-where"

const state = vi.hoisted(() => ({
  divisionIds: undefined as string[] | undefined,
  invoices: [] as Record<string, unknown>[],
  groupByWhere: [] as unknown[],
}))

type Row = Record<string, unknown>

vi.mock("@/lib/db", () => ({
  prisma: {
    invoice: {
      findMany: vi.fn(async ({ where, take }: { where?: Row; take?: number }) =>
        state.invoices.filter((i) => matchesWhere(i, where)).slice(0, take ?? Infinity),
      ),
      count: vi.fn(
        async ({ where }: { where?: Row }) =>
          state.invoices.filter((i) => matchesWhere(i, where)).length,
      ),
      groupBy: vi.fn(async ({ where }: { where?: Row }) => {
        state.groupByWhere.push(where)
        const groups = new Map<string, { status: string; disputeStatus: string; n: number; sum: number }>()
        for (const i of state.invoices.filter((r) => matchesWhere(r, where))) {
          const key = `${i.status}|${i.disputeStatus}`
          const g = groups.get(key) ?? {
            status: String(i.status),
            disputeStatus: String(i.disputeStatus),
            n: 0,
            sum: 0,
          }
          g.n += 1
          g.sum += Number(i.totalInvoiceCost)
          groups.set(key, g)
        }
        return Array.from(groups.values()).map((g) => ({
          status: g.status,
          disputeStatus: g.disputeStatus,
          _count: { _all: g.n },
          _sum: { totalInvoiceCost: g.sum },
        }))
      }),
    },
  },
}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "v1", name: "V1" },
    user: { id: "u1" },
    divisionIds: state.divisionIds,
  })),
}))
vi.mock("@/lib/invoices/vendor-rows", () => ({
  VENDOR_INVOICE_SELECT: {},
  gateVendorInvoicePricing: vi.fn(async (rows: unknown[]) => rows),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

import { getInvoicesForVendor } from "@/lib/actions/vendor-invoices"
import { summarizeVendorInvoiceGroups } from "@/lib/invoices/vendor-summary"

function invoice(i: number, status: string, amount: number, over: Row = {}): Row {
  return {
    id: `inv-${status}-${i}`,
    vendorId: "v1",
    purchaseOrderId: null,
    status,
    disputeStatus: "none",
    totalInvoiceCost: amount,
    invoiceDate: new Date(2026, 0, 1 + (i % 300)),
    ...over,
  }
}

function seed(): Row[] {
  const rows: Row[] = []
  for (let i = 0; i < 150; i++) rows.push(invoice(i, "submitted", 10))
  for (let i = 0; i < 40; i++) rows.push(invoice(i, "paid", 100))
  for (let i = 0; i < 20; i++) rows.push(invoice(i, "verified", 5))
  for (let i = 0; i < 6; i++) rows.push(invoice(i, "pending", 1, { disputeStatus: "disputed" }))
  for (let i = 0; i < 2; i++) rows.push(invoice(i, "disputed", 7))
  for (let i = 0; i < 9; i++) rows.push(invoice(i, "draft", 1_000))
  for (let i = 0; i < 4; i++) rows.push(invoice(i, "void", 50_000))
  rows.push(invoice(0, "void", 50_000, { disputeStatus: "disputed" }))
  rows.push(invoice(0, "submitted", 99_999, { vendorId: "v-other" }))
  return rows
}

beforeEach(() => {
  state.divisionIds = undefined
  state.invoices = seed()
  state.groupByWhere = []
})

describe("vendor invoices hero — server-side over every visible invoice", () => {
  it("counts all 227 non-void invoices, drafts included, although the list loads 200", async () => {
    const res = await getInvoicesForVendor({ pageSize: 200 })
    expect(res.invoices).toHaveLength(200)
    expect(res.total).toBe(232)
    expect(res.summary.totalCount).toBe(227)
  })

  it("void invoices are left out of every money total and status count but stay in the list", async () => {
    const res = await getInvoicesForVendor({ pageSize: 200, status: "void" })
    expect(res.invoices.filter((i) => i.status === "void")).toHaveLength(5)
    expect(res.summary.totalInvoiced).toBe(
      150 * 10 + 40 * 100 + 20 * 5 + 6 * 1 + 2 * 7 + 9 * 1_000,
    )
    expect(res.summary.disputedCount).toBe(8)
    expect(res.summary.totalCount).toBe(227)
  })

  it("drafts count in Total Invoiced and Outstanding, as before Dec 1", async () => {
    const res = await getInvoicesForVendor({ pageSize: 200 })
    expect(res.summary.drafts).toEqual({ count: 9, amount: 9_000 })
    expect(res.summary.paidAmount).toBe(4_000)
    expect(res.summary.outstandingAmount).toBe(150 * 10 + 20 * 5 + 9 * 1_000)
    expect(res.summary.tabCounts).toEqual({
      all: 232,
      draft: 9,
      submitted: 156,
      approved: 20,
      paid: 40,
      disputed: 8,
    })
  })

  it("is scoped to the caller vendor and its visible divisions", async () => {
    state.divisionIds = ["d-recon"]
    const res = await getInvoicesForVendor({ pageSize: 200 })
    const where = JSON.stringify(state.groupByWhere[0])
    expect(where).toContain('"vendorId":"v1"')
    expect(where).toContain('"purchaseOrderId":null')
    expect(res.summary.totalInvoiced).not.toBeGreaterThan(99_999)
  })

  it("the All count equals the rows the All tab lists, voids included", async () => {
    const res = await getInvoicesForVendor({ pageSize: 200 })
    expect(res.summary.tabCounts.all).toBe(res.total)
    expect(res.summary.tabCounts.all).toBe(
      state.invoices.filter((i) => i.vendorId === "v1").length,
    )
    const { draft, submitted, approved, paid } = res.summary.tabCounts
    const voids = state.invoices.filter((i) => i.vendorId === "v1" && i.status === "void").length
    expect(draft + submitted + approved + paid + 2 + voids).toBe(res.summary.tabCounts.all)
  })

  it("the list's cap note uses the same All count", () => {
    const src = readFileSync(
      join(__dirname, "../../../components/vendor/invoices/vendor-invoice-list.tsx"),
      "utf8",
    )
    expect(src).toContain("const listedTotal = summary.tabCounts.all")
    expect(src).not.toContain("data?.total")
  })

  it("ignores the page's status filter", async () => {
    const res = await getInvoicesForVendor({ pageSize: 20, status: "paid" })
    expect(res.summary.totalCount).toBe(227)
    expect(JSON.stringify(state.groupByWhere[0])).not.toContain('"status":"paid"')
  })
})

describe("summarizeVendorInvoiceGroups", () => {
  it("returns zeros for no invoices", () => {
    expect(summarizeVendorInvoiceGroups([])).toMatchObject({
      totalCount: 0,
      totalInvoiced: 0,
      drafts: { count: 0, amount: 0 },
    })
  })

  it("rounds sums to cents", () => {
    const s = summarizeVendorInvoiceGroups([
      { status: "submitted", disputeStatus: "none", count: 3, amount: 0.1 + 0.2 },
    ])
    expect(s.totalInvoiced).toBe(0.3)
  })
})
