import { describe, expect, it, vi } from "vitest"

const { recompute, invoiceCreate, persist } = vi.hoisted(() => ({
  recompute: vi.fn(async () => undefined),
  invoiceCreate: vi.fn(async () => ({ id: "inv-1", invoiceNumber: "INV-100", status: "submitted" })),
  persist: vi.fn(async () => ({ discrepancyCount: 2 })),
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
vi.mock("@/lib/db", () => {
  const prisma = {
    contract: { count: vi.fn(async () => 1) },
    purchaseOrder: { count: vi.fn(async () => 0) },
    invoice: { findFirst: vi.fn(async () => null), create: invoiceCreate },
    $executeRaw: vi.fn(async () => 0),
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  }
  return { prisma }
})
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({ vendor: { id: "ven-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => undefined) }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }))
vi.mock("@/lib/alerts/invoice-pricing-alerts", () => ({
  syncPricingErrorAlertsSafely: vi.fn(async () => undefined),
}))
vi.mock("@/lib/invoices/validation-store", () => ({
  persistInvoiceValidation: persist,
}))
vi.mock("@/lib/contracts/recompute/after-invoice-change", () => ({
  recomputeAccrualsAfterInvoiceChange: recompute,
}))

import { submitVendorInvoice } from "@/lib/actions/vendor-invoices"

describe("submitVendorInvoice", () => {
  it("re-accrues the facility's payment rebates for the submitting vendor after the invoice is written", async () => {
    const result = await submitVendorInvoice({
      facilityId: "fac-1",
      invoiceNumber: "INV-100",
      invoiceDate: "2026-11-15",
      totalAmount: 1000,
    } as Parameters<typeof submitVendorInvoice>[0])
    expect(result).toEqual({
      ok: true,
      data: { id: "inv-1", invoiceNumber: "INV-100", status: "submitted" },
    })
    expect(invoiceCreate).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenCalledWith("inv-1", "fac-1")
    expect(recompute).toHaveBeenCalledWith("fac-1", ["ven-1"])
    expect(invoiceCreate.mock.invocationCallOrder[0]).toBeLessThan(recompute.mock.invocationCallOrder[0])
  })

  it("returns the refusal text for a business-rule refusal", async () => {
    const { prisma } = await import("@/lib/db")
    vi.mocked(prisma.contract.count).mockResolvedValueOnce(0)
    const result = await submitVendorInvoice({
      facilityId: "fac-2",
      invoiceNumber: "INV-101",
      totalAmount: 10,
    } as Parameters<typeof submitVendorInvoice>[0])
    expect(result).toEqual({
      ok: false,
      error:
        "No relationship with this facility — invoices are only allowed at facilities you already serve.",
    })
  })

  it("never returns raw database error text to the vendor", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const dbError = Object.assign(
      new Error('Invalid `prisma.invoice.create()` invocation: relation "invoice" column "secret_col"'),
      { name: "PrismaClientKnownRequestError", code: "P2010" },
    )
    invoiceCreate.mockRejectedValueOnce(dbError)
    const result = await submitVendorInvoice({
      facilityId: "fac-1",
      invoiceNumber: "INV-102",
      totalAmount: 10,
    } as Parameters<typeof submitVendorInvoice>[0])
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).not.toMatch(/prisma|secret_col|P2010|database/i)
    expect(result.error).toMatch(/could not be submitted/)
    expect(errSpy).toHaveBeenCalled()
    errSpy.mockRestore()
  })

  it("returns success with a warning when the recompute fails after the invoice is written", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    recompute.mockRejectedValueOnce(new Error("lock timeout on rebate"))
    const result = await submitVendorInvoice({
      facilityId: "fac-1",
      invoiceNumber: "INV-103",
      totalAmount: 10,
    } as Parameters<typeof submitVendorInvoice>[0])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.id).toBe("inv-1")
    expect(result.data.warning).toMatch(/submitted/)
    expect(result.data.warning).toMatch(/do not need to resubmit/)
    expect(result.data.warning).not.toMatch(/lock timeout/)
    errSpy.mockRestore()
  })
})
