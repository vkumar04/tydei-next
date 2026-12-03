import { describe, it, expect, vi } from "vitest"
import type Stripe from "stripe"
import { loadOrgBillingSnapshot } from "@/lib/billing/org-billing"

function fakeStripe(opts: { customerId: string | null; discounted?: boolean }): Stripe {
  const sub = {
    id: "sub_1",
    status: "active",
    currency: "usd",
    cancel_at_period_end: false,
    discounts: opts.discounted ? [{ source: { coupon: "co_20" } }] : [],
    customer: "cus_1",
    default_payment_method: null,
    items: {
      data: [
        {
          quantity: 1,
          current_period_end: 1_800_000_000,
          discounts: [],
          price: {
            unit_amount: 50000,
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
  return {
    customers: {
      search: vi.fn().mockResolvedValue({ data: opts.customerId ? [{ id: opts.customerId }] : [] }),
      retrieve: vi.fn().mockResolvedValue({
        id: "cus_1",
        invoice_settings: {
          default_payment_method: {
            card: { brand: "visa", last4: "4242", exp_month: 3, exp_year: 2030 },
          },
        },
      }),
    },
    subscriptions: {
      search: vi.fn().mockResolvedValue({ data: [] }),
      list: vi.fn().mockResolvedValue({ data: [sub, { ...sub, id: "sub_old", status: "canceled" }] }),
    },
    products: {
      retrieve: vi.fn().mockResolvedValue({ id: "prod_1", name: "Vendor Pro" }),
    },
    coupons: {
      retrieve: vi.fn().mockResolvedValue({
        id: "co_20",
        percent_off: 20,
        amount_off: null,
        currency: null,
        duration: "forever",
        duration_in_months: null,
        valid: true,
      }),
    },
    invoices: {
      list: vi.fn().mockResolvedValue({
        data: [
          {
            id: "in_1",
            number: "INV-0001",
            currency: "usd",
            hosted_invoice_url: "https://example.com/in_1",
            customer_email: "billing@example.com",
            customer_name: "Vendor",
            amount_due: 50000,
            amount_paid: 50000,
            amount_remaining: 0,
            status: "paid",
            created: 1_790_000_000,
            due_date: null,
            period_start: 1_790_000_000,
            period_end: 1_792_000_000,
            invoice_pdf: "https://example.com/in_1.pdf",
          },
        ],
      }),
    },
  } as unknown as Stripe
}

describe("loadOrgBillingSnapshot", () => {
  it("reports no_customer when the organization has no Stripe customer", async () => {
    expect(await loadOrgBillingSnapshot(fakeStripe({ customerId: null }), "org-1")).toEqual({
      status: "no_customer",
    })
  })

  it("returns live subscriptions, the default card and invoices from Stripe", async () => {
    const snap = await loadOrgBillingSnapshot(fakeStripe({ customerId: "cus_1" }), "org-1")
    expect(snap.status).toBe("ok")
    if (snap.status !== "ok") return
    expect(snap.subscriptions).toHaveLength(1)
    expect(snap.subscriptions[0]).toMatchObject({
      planName: "Vendor Pro",
      status: "active",
      monthlyAmount: 500,
      currentPeriodEnd: new Date(1_800_000_000 * 1000).toISOString(),
    })
    expect(snap.paymentMethod).toEqual({ brand: "visa", last4: "4242", expMonth: 3, expYear: 2030 })
    expect(snap.invoices[0]).toEqual({
      id: "in_1",
      number: "INV-0001",
      date: new Date(1_790_000_000 * 1000).toISOString(),
      period: expect.any(String),
      status: "paid",
      amount: 500,
      currency: "USD",
      hostedUrl: "https://example.com/in_1",
      pdfUrl: "https://example.com/in_1.pdf",
    })
  })

  it("never expands deeper than Stripe's four-level limit and names products separately", async () => {
    const stripe = fakeStripe({ customerId: "cus_1" })
    await loadOrgBillingSnapshot(stripe, "org-1")
    const listArgs = vi.mocked(stripe.subscriptions.list).mock.calls[0][0] as { expand: string[] }
    for (const path of listArgs.expand) expect(path.split(".").length).toBeLessThanOrEqual(4)
    expect(stripe.products.retrieve).toHaveBeenCalledWith("prod_1")
  })

  it("applies subscription discounts with the same reducer as admin MRR", async () => {
    const snap = await loadOrgBillingSnapshot(
      fakeStripe({ customerId: "cus_1", discounted: true }),
      "org-1",
    )
    if (snap.status !== "ok") throw new Error("expected ok")
    expect(snap.subscriptions[0].monthlyAmount).toBe(400)
  })
})
