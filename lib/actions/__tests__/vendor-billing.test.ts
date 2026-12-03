import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const requireVendor = vi.hoisted(() => vi.fn())
const requireCan = vi.hoisted(() => vi.fn())
const loadOrgBillingSnapshot = vi.hoisted(() => vi.fn())
const getStripe = vi.hoisted(() => vi.fn(() => ({})))

vi.mock("@/lib/actions/auth", () => ({ requireVendor }))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCan }))
vi.mock("@/lib/stripe", () => ({ getStripe }))
vi.mock("@/lib/billing/org-billing", () => ({ loadOrgBillingSnapshot }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

import { getVendorBilling } from "@/lib/actions/vendor-billing"

const ORIGINAL_KEY = process.env.STRIPE_SECRET_KEY

beforeEach(() => {
  vi.clearAllMocks()
  requireVendor.mockResolvedValue({ vendor: { id: "v-1", organizationId: "org-1" } })
  requireCan.mockResolvedValue({ tier: "super", side: "vendor" })
  process.env.STRIPE_SECRET_KEY = "sk_test_dummy"
})

afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.STRIPE_SECRET_KEY
  else process.env.STRIPE_SECRET_KEY = ORIGINAL_KEY
})

describe("getVendorBilling", () => {
  it("reports not_configured without touching Stripe when no key is set", async () => {
    delete process.env.STRIPE_SECRET_KEY
    expect(await getVendorBilling()).toEqual({ status: "not_configured" })
    expect(getStripe).not.toHaveBeenCalled()
    expect(loadOrgBillingSnapshot).not.toHaveBeenCalled()
  })

  it("reports unavailable and logs when Stripe fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const failure = new Error("stripe down")
    loadOrgBillingSnapshot.mockRejectedValue(failure)
    expect(await getVendorBilling()).toEqual({ status: "unavailable" })
    expect(consoleError).toHaveBeenCalledWith("[getVendorBilling]", failure, { vendorId: "v-1" })
    consoleError.mockRestore()
  })

  it("reads the session vendor's organization only", async () => {
    loadOrgBillingSnapshot.mockResolvedValue({ status: "no_customer" })
    expect(await getVendorBilling()).toEqual({ status: "no_customer" })
    expect(loadOrgBillingSnapshot).toHaveBeenCalledWith(expect.anything(), "org-1")
    expect(requireCan).toHaveBeenCalledWith("settings.view")
  })

  it("refuses callers without settings.view before reading billing", async () => {
    requireCan.mockRejectedValue(new Error("Settings access requires a Super User"))
    await expect(getVendorBilling()).rejects.toThrow()
    expect(loadOrgBillingSnapshot).not.toHaveBeenCalled()
  })
})
