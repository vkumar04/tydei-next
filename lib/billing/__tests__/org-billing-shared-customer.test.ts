import { describe, it, expect, vi } from "vitest"
import type Stripe from "stripe"
import { loadOrgBillingSnapshot } from "@/lib/billing/org-billing"
import { resolveOrgStripeCustomer } from "@/lib/billing/stripe-customer"

function card(last4: string) {
  return { card: { brand: "visa", last4, exp_month: 1, exp_year: 2031 } }
}

function subFor(id: string, org: string, last4: string, unitAmount: number) {
  return {
    id,
    status: "active",
    currency: "usd",
    cancel_at_period_end: false,
    metadata: { organizationId: org },
    discounts: [],
    customer: "cus_shared",
    default_payment_method: card(last4),
    items: {
      data: [
        {
          quantity: 1,
          current_period_end: 1_800_000_000,
          discounts: [],
          price: {
            unit_amount: unitAmount,
            recurring: { interval: "month", interval_count: 1 },
            type: "recurring",
            billing_scheme: "per_unit",
            nickname: null,
            product: "prod_1",
          },
        },
      ],
    },
  }
}

function invoiceFor(id: string, sub: string | null) {
  return {
    id,
    number: id.toUpperCase(),
    currency: "usd",
    amount_due: 1000,
    status: "paid",
    created: 1_790_000_000,
    period_start: 1_790_000_000,
    period_end: 1_792_000_000,
    hosted_invoice_url: null,
    invoice_pdf: null,
    parent: sub ? { subscription_details: { subscription: sub } } : null,
  }
}

function sharedCustomerStripe(): Stripe {
  return {
    customers: {
      search: vi.fn().mockResolvedValue({ data: [] }),
      retrieve: vi.fn().mockResolvedValue({
        id: "cus_shared",
        invoice_settings: { default_payment_method: card("9999") },
      }),
    },
    subscriptions: {
      search: vi.fn().mockResolvedValue({ data: [{ id: "sub_a", customer: "cus_shared" }] }),
      list: vi.fn().mockResolvedValue({
        data: [subFor("sub_a", "org-1", "1111", 10000), subFor("sub_b", "org-2", "2222", 90000)],
      }),
    },
    products: { retrieve: vi.fn().mockResolvedValue({ id: "prod_1", name: "Plan" }) },
    coupons: { retrieve: vi.fn() },
    invoices: {
      list: vi.fn().mockResolvedValue({
        data: [invoiceFor("in_a", "sub_a"), invoiceFor("in_b", "sub_b"), invoiceFor("in_x", null)],
      }),
    },
  } as unknown as Stripe
}

describe("loadOrgBillingSnapshot on a Stripe customer shared by two organizations", () => {
  it("shows only the caller's subscriptions, their invoices and their card", async () => {
    const snap = await loadOrgBillingSnapshot(sharedCustomerStripe(), "org-1")
    if (snap.status !== "ok") throw new Error("expected ok")
    expect(snap.subscriptions.map((s) => s.id)).toEqual(["sub_a"])
    expect(snap.subscriptions[0].monthlyAmount).toBe(100)
    expect(snap.invoices.map((i) => i.id)).toEqual(["in_a"])
    expect(snap.paymentMethod?.last4).toBe("1111")
  })

  it("gives the other organization only its own slice", async () => {
    const snap = await loadOrgBillingSnapshot(sharedCustomerStripe(), "org-2")
    if (snap.status !== "ok") throw new Error("expected ok")
    expect(snap.subscriptions.map((s) => s.id)).toEqual(["sub_b"])
    expect(snap.invoices.map((i) => i.id)).toEqual(["in_b"])
    expect(snap.paymentMethod?.last4).toBe("2222")
  })
})

describe("resolveOrgStripeCustomer", () => {
  it("picks the oldest tagged customer deterministically and logs the duplicates", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const stripe = {
      customers: {
        search: vi.fn().mockResolvedValue({
          data: [
            { id: "cus_new", created: 200 },
            { id: "cus_old", created: 100 },
          ],
        }),
      },
      subscriptions: { search: vi.fn() },
    } as unknown as Stripe
    expect(await resolveOrgStripeCustomer(stripe, "org-1")).toEqual({
      customerId: "cus_old",
      taggedToOrg: true,
    })
    expect(warn).toHaveBeenCalledWith(
      "[resolveOrgStripeCustomer] several Stripe customers carry this organization",
      expect.objectContaining({ using: "cus_old" }),
    )
    warn.mockRestore()
  })
})
