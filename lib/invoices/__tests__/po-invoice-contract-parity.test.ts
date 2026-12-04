import { beforeEach, describe, expect, it, vi } from "vitest"

interface FakeContract {
  id: string
  name: string
  effectiveDate: Date
  expirationDate: Date
}

interface FakePricing {
  id: string
  contractId: string
  vendorItemNo: string
  description: string | null
  category: string | null
  unitPrice: number
  listPrice: number | null
  uom: string
  effectiveDate: Date | null
  expirationDate: Date | null
}

const state = vi.hoisted(() => ({
  contracts: [] as FakeContract[],
  pricing: [] as FakePricing[],
}))

vi.mock("@/lib/db", () => {
  const prisma = {
    contract: { findMany: vi.fn(async () => state.contracts) },
    contractPricing: {
      findMany: vi.fn(async (args: { where: { id: { in: string[] } } }) =>
        state.pricing.filter((p) => args.where.id.in.includes(p.id)),
      ),
    },
    $queryRaw: vi.fn(async () => state.pricing.map((p) => ({ id: p.id }))),
  }
  return { prisma }
})

import { prisma } from "@/lib/db"
import { resolvePOLineContracts } from "@/lib/purchase-orders/line-contracts"
import { loadPricingBySku } from "@/lib/invoices/validation-store"
import { validateInvoiceLines } from "@/lib/invoices/validation"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

const DATE = new Date("2026-11-15T00:00:00Z")
const contract = (id: string): FakeContract => ({
  id,
  name: `Contract ${id}`,
  effectiveDate: new Date("2025-01-01T00:00:00Z"),
  expirationDate: new Date("2028-01-01T00:00:00Z"),
})
const price = (
  contractId: string,
  sku: string,
  unitPrice: number,
  window: { from?: string; to?: string } = {},
): FakePricing => ({
  id: `${contractId}-${sku}`,
  contractId,
  vendorItemNo: sku,
  description: null,
  category: null,
  unitPrice,
  listPrice: null,
  uom: "EA",
  effectiveDate: window.from ? new Date(`${window.from}T00:00:00Z`) : null,
  expirationDate: window.to ? new Date(`${window.to}T00:00:00Z`) : null,
})

async function resolveBoth(sku: string, chosenContractId: string | null) {
  const po = await resolvePOLineContracts(
    prisma,
    {},
    [{ vendorItemNo: sku, unitPrice: 0, contractId: chosenContractId }],
    DATE,
  )
  const poLine = po.lines[0]!
  const pricingBySku = await loadPricingBySku({
    facilityId: "fac-1",
    vendorId: "ven-1",
    invoiceDate: DATE,
    skus: new Set([normalizeSku(sku)]),
  })
  const [invoiceLine] = validateInvoiceLines({
    lines: [{ id: "l1", vendorItemNo: sku, invoicePrice: 11, invoiceQuantity: 1, uom: "EA" }],
    pricingBySku,
    po: {
      contractId: po.summary.contractId,
      lines: [{ vendorItemNo: sku, quantity: 5, unitPrice: 11, uom: "EA", contractId: poLine.contractId }],
    },
    earlierPoBilling: [],
  })
  return { poLine, invoiceLine: invoiceLine! }
}

beforeEach(() => {
  state.contracts = [contract("c1"), contract("c2")]
  state.pricing = []
})

describe("a PO line and its invoice line resolve the same contract and price", () => {
  it("uses the contract chosen on the PO line when two contracts carry the item", async () => {
    state.pricing = [price("c1", "X-1", 10), price("c2", "X-1", 12)]
    const { poLine, invoiceLine } = await resolveBoth("X-1", "c2")
    expect(poLine).toMatchObject({ contractId: "c2", contractPrice: 12 })
    expect(invoiceLine).toMatchObject({ contractId: "c2", contractPrice: 12, contractSource: "po_line" })
  })

  it("ignores a pricing row that is not in force on the date, on both sides", async () => {
    state.pricing = [
      price("c1", "Z-1", 10, { to: "2026-06-30" }),
      price("c2", "Z-1", 12, { from: "2026-07-01" }),
    ]
    const { poLine, invoiceLine } = await resolveBoth("Z-1", null)
    expect(poLine).toMatchObject({ contractId: "c2", contractPrice: 12, ambiguousContractIds: [] })
    expect(invoiceLine).toMatchObject({ contractId: "c2", contractPrice: 12 })
    expect(invoiceLine.flags).not.toContain("ambiguous_contract")
  })

  it("takes the same first match on both sides when two in-force contracts carry the item and nothing picks one", async () => {
    state.pricing = [price("c2", "W-1", 12), price("c1", "W-1", 10)]
    const { poLine, invoiceLine } = await resolveBoth("W-1", null)
    expect(poLine).toMatchObject({ contractId: "c1", contractPrice: 10, ambiguousContractIds: [] })
    expect(invoiceLine).toMatchObject({ contractId: "c1", contractPrice: 10 })
  })

  it("the first match is the pricing row with the latest effective date", async () => {
    state.pricing = [
      price("c1", "W-1", 10, { from: "2025-02-01" }),
      price("c2", "W-1", 12, { from: "2025-06-01" }),
    ]
    const { poLine, invoiceLine } = await resolveBoth("W-1", null)
    expect(poLine).toMatchObject({ contractId: "c2", contractPrice: 12 })
    expect(invoiceLine).toMatchObject({ contractId: "c2", contractPrice: 12 })
  })

  it("treats an item priced only by an expired row as off-contract on both sides", async () => {
    state.pricing = [price("c1", "E-1", 10, { to: "2026-01-01" })]
    const { poLine, invoiceLine } = await resolveBoth("E-1", null)
    expect(poLine).toMatchObject({ contractId: null, isOffContract: true })
    expect(invoiceLine.flags).toEqual(["off_contract"])
  })
})
