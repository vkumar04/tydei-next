import { describe, expect, it, vi } from "vitest"

const { recompute, invoiceCreate } = vi.hoisted(() => ({
  recompute: vi.fn(async () => undefined),
  invoiceCreate: vi.fn(async () => ({ id: "inv-1" })),
}))

vi.mock("@/lib/divisions/caller-divisions", async () => {
  const auth = await import("@/lib/actions/auth")
  return {
    callerVendorDivisionIds: vi.fn(async () => undefined),
    divisionScopeWhere: vi.fn(async () => ({})),
    requireVendorDivisionScope: vi.fn(async () => ({
      ...(await auth.requireVendor()),
      divisionIds: undefined,
    })),
  }
})
vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { count: vi.fn(async () => 1) },
    purchaseOrder: { count: vi.fn(async () => 0) },
    invoice: { findFirst: vi.fn(async () => null), create: invoiceCreate },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({ vendor: { id: "ven-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => undefined) }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }))
vi.mock("@/lib/contracts/recompute/after-invoice-change", () => ({
  recomputeAccrualsAfterInvoiceChange: recompute,
}))

import { submitVendorInvoice } from "@/lib/actions/vendor-invoices"

describe("submitVendorInvoice", () => {
  it("re-accrues the facility's payment rebates for the submitting vendor after the invoice is written", async () => {
    await submitVendorInvoice({
      facilityId: "fac-1",
      invoiceNumber: "INV-100",
      invoiceDate: "2026-11-15",
      totalAmount: 1000,
    } as Parameters<typeof submitVendorInvoice>[0])
    expect(invoiceCreate).toHaveBeenCalledTimes(1)
    expect(recompute).toHaveBeenCalledWith("fac-1", ["ven-1"])
    expect(invoiceCreate.mock.invocationCallOrder[0]).toBeLessThan(recompute.mock.invocationCallOrder[0])
  })
})
