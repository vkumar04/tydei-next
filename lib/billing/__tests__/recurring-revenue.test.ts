import { describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"
import {
  loadRecurringRevenue,
  subscriptionMonthly,
  subscriptionMonthlyAmount,
  summarizeRecurringRevenue,
} from "../recurring-revenue"

const NOW = 1_780_000_000

function item(
  unitAmount: number | null,
  interval: Stripe.Price.Recurring.Interval,
  overrides: {
    intervalCount?: number
    quantity?: number
    billingScheme?: Stripe.Price.BillingScheme
    usageType?: Stripe.Price.Recurring.UsageType
    discounts?: (string | Stripe.Discount)[]
  } = {},
): Stripe.SubscriptionItem {
  return {
    id: `si_${interval}_${unitAmount}`,
    quantity: overrides.quantity ?? 1,
    discounts: overrides.discounts ?? [],
    price: {
      unit_amount: unitAmount,
      billing_scheme: overrides.billingScheme ?? "per_unit",
      recurring: {
        interval,
        interval_count: overrides.intervalCount ?? 1,
        usage_type: overrides.usageType ?? "licensed",
      },
    },
  } as unknown as Stripe.SubscriptionItem
}

function coupon(overrides: Partial<Stripe.Coupon>): Stripe.Coupon {
  return {
    id: overrides.id ?? "co_1",
    object: "coupon",
    amount_off: null,
    percent_off: null,
    currency: null,
    duration: "forever",
    ...overrides,
  } as Stripe.Coupon
}

function discount(c: Stripe.Coupon | string, end: number | null = null): Stripe.Discount {
  return {
    id: `di_${typeof c === "string" ? c : c.id}`,
    object: "discount",
    end,
    source: { type: "coupon", coupon: c },
  } as unknown as Stripe.Discount
}

function subscription(
  status: Stripe.Subscription.Status,
  items: Stripe.SubscriptionItem[],
  overrides: {
    currency?: string
    discounts?: (string | Stripe.Discount)[]
    customer?: string | Stripe.Customer
  } = {},
): Stripe.Subscription {
  return {
    id: `sub_${status}`,
    status,
    currency: overrides.currency ?? "usd",
    discounts: overrides.discounts ?? [],
    customer: overrides.customer ?? "cus_1",
    items: { data: items },
  } as unknown as Stripe.Subscription
}

describe("subscriptionMonthlyAmount", () => {
  it("normalizes yearly, multi-month and quantity-priced items to a monthly amount", () => {
    const sub = subscription("active", [
      item(120_000, "year"),
      item(30_000, "month", { intervalCount: 3 }),
      item(4_900, "month", { quantity: 2 }),
    ])
    expect(subscriptionMonthlyAmount(sub)).toBeCloseTo(100 + 100 + 98, 6)
  })

  it("ignores items without a recurring unit price", () => {
    expect(subscriptionMonthlyAmount(subscription("active", [item(null, "month")]))).toBe(0)
  })
})

describe("subscriptionMonthly discounts", () => {
  it("applies a percent-off subscription discount", () => {
    const sub = subscription("active", [item(50_000, "month")], {
      discounts: [discount(coupon({ percent_off: 20 }))],
    })
    expect(subscriptionMonthly(sub, new Map(), NOW).amount).toBeCloseTo(400, 6)
  })

  it("spreads an amount-off discount over the billing interval, in the same currency only", () => {
    const yearly = subscription("active", [item(120_000, "year")], {
      discounts: [discount(coupon({ amount_off: 12_000, currency: "usd" }))],
    })
    expect(subscriptionMonthly(yearly, new Map(), NOW).amount).toBeCloseTo(90, 6)

    const foreign = subscription("active", [item(120_000, "year")], {
      discounts: [discount(coupon({ amount_off: 12_000, currency: "eur" }))],
    })
    expect(subscriptionMonthly(foreign, new Map(), NOW).amount).toBeCloseTo(100, 6)
  })

  it("resolves coupons referenced by id through the lookup", () => {
    const sub = subscription("active", [item(10_000, "month")], {
      discounts: [discount("co_half")],
    })
    const coupons = new Map([["co_half", coupon({ id: "co_half", percent_off: 50 })]])
    expect(subscriptionMonthly(sub, coupons, NOW).amount).toBeCloseTo(50, 6)
  })

  it("falls back to the customer's discount when the subscription has none", () => {
    const customer = {
      id: "cus_9",
      object: "customer",
      discount: discount(coupon({ percent_off: 10 })),
    } as unknown as Stripe.Customer
    const sub = subscription("active", [item(10_000, "month")], { customer })
    expect(subscriptionMonthly(sub, new Map(), NOW).amount).toBeCloseTo(90, 6)
  })

  it("ignores expired and one-time discounts, and never goes negative", () => {
    const expired = subscription("active", [item(10_000, "month")], {
      discounts: [discount(coupon({ percent_off: 50 }), NOW - 1)],
    })
    expect(subscriptionMonthly(expired, new Map(), NOW).amount).toBe(100)

    const once = subscription("active", [item(10_000, "month")], {
      discounts: [discount(coupon({ percent_off: 50, duration: "once" }))],
    })
    expect(subscriptionMonthly(once, new Map(), NOW).amount).toBe(100)

    const huge = subscription("active", [item(10_000, "month")], {
      discounts: [discount(coupon({ amount_off: 999_999, currency: "usd" }))],
    })
    expect(subscriptionMonthly(huge, new Map(), NOW).amount).toBe(0)
  })

  it("applies item-level discounts to their own item", () => {
    const sub = subscription("active", [
      item(10_000, "month", { discounts: [discount(coupon({ percent_off: 100 }))] }),
      item(5_000, "month"),
    ])
    expect(subscriptionMonthly(sub, new Map(), NOW).amount).toBeCloseTo(50, 6)
  })

  it("excludes tiered and metered items and counts them instead of reading them as $0", () => {
    const sub = subscription("active", [
      item(10_000, "month"),
      item(null, "month", { billingScheme: "tiered" }),
      item(25, "month", { usageType: "metered" }),
    ])
    expect(subscriptionMonthly(sub, new Map(), NOW)).toEqual({ amount: 100, unpricedItems: 2 })
  })
})

describe("summarizeRecurringRevenue", () => {
  it("counts active and past-due subscriptions, and reports trialing separately", () => {
    const summary = summarizeRecurringRevenue(
      [
        subscription("active", [item(49_900, "month")]),
        subscription("past_due", [item(99_900, "month")]),
        subscription("canceled", [item(49_900, "month")]),
        subscription("trialing", [item(49_900, "month")]),
        subscription("unpaid", [item(49_900, "month")]),
      ],
      new Map(),
      NOW,
    )
    expect(summary).toEqual({
      currency: "usd",
      mrr: 1_498,
      billableSubscriptions: 2,
      activeSubscriptions: 1,
      pastDueSubscriptions: 1,
      trialingSubscriptions: 1,
      avgRevenuePerAccount: 749,
      otherCurrencies: [],
      otherCurrencySubscriptions: 0,
      unpricedItems: 0,
    })
  })

  it("never sums a foreign currency into the platform MRR", () => {
    const summary = summarizeRecurringRevenue(
      [
        subscription("active", [item(10_000, "month")]),
        subscription("active", [item(20_000, "month")], { currency: "eur" }),
        subscription("active", [item(30_000, "month")], { currency: "EUR" }),
      ],
      new Map(),
      NOW,
    )
    expect(summary.mrr).toBe(100)
    expect(summary.billableSubscriptions).toBe(1)
    expect(summary.activeSubscriptions).toBe(1)
    expect(summary.otherCurrencies).toEqual([{ currency: "eur", mrr: 500, subscriptions: 2 }])
    expect(summary.otherCurrencySubscriptions).toBe(2)
  })

  it("the active and past-due counts sum to the USD subscriptions behind the headline", () => {
    const summary = summarizeRecurringRevenue(
      [
        subscription("active", [item(10_000, "month")]),
        subscription("past_due", [item(10_000, "month")]),
        subscription("past_due", [item(20_000, "month")], { currency: "gbp" }),
        subscription("active", [item(20_000, "month")], { currency: "eur" }),
        subscription("trialing", [item(20_000, "month")], { currency: "eur" }),
      ],
      new Map(),
      NOW,
    )
    expect(summary.activeSubscriptions + summary.pastDueSubscriptions).toBe(
      summary.billableSubscriptions,
    )
    expect(summary.activeSubscriptions).toBe(1)
    expect(summary.pastDueSubscriptions).toBe(1)
    expect(summary.otherCurrencySubscriptions).toBe(2)
    expect(summary.trialingSubscriptions).toBe(1)
  })

  it("surfaces the excluded usage-priced item count", () => {
    const summary = summarizeRecurringRevenue(
      [subscription("active", [item(10_000, "month"), item(null, "month", { billingScheme: "tiered" })])],
      new Map(),
      NOW,
    )
    expect(summary.unpricedItems).toBe(1)
    expect(summary.mrr).toBe(100)
  })

  it("reports zero MRR when there are no billable subscriptions", () => {
    expect(summarizeRecurringRevenue([], new Map(), NOW)).toMatchObject({
      mrr: 0,
      billableSubscriptions: 0,
      avgRevenuePerAccount: 0,
    })
  })
})

describe("loadRecurringRevenue", () => {
  it("pages every non-cancelled subscription with discounts expanded and resolves bare coupon ids", async () => {
    const autoPagingToArray = vi.fn(async () => [
      subscription("active", [item(49_900, "month")], { discounts: [discount("co_10")] }),
      subscription("past_due", [item(10_000, "month")]),
    ])
    const list = vi.fn(() => ({ autoPagingToArray }))
    const retrieve = vi.fn(async (id: string) => coupon({ id, percent_off: 10 }))
    const stripe = {
      subscriptions: { list },
      coupons: { retrieve },
    } as unknown as Stripe
    const summary = await loadRecurringRevenue(stripe)
    expect(list).toHaveBeenCalledWith({
      limit: 100,
      expand: ["data.discounts", "data.customer", "data.items.data.discounts"],
    })
    expect(list.mock.calls[0]).not.toContainEqual(expect.objectContaining({ status: "active" }))
    expect(retrieve).toHaveBeenCalledWith("co_10")
    expect(summary.mrr).toBeCloseTo(449.1 + 100, 2)
    expect(summary.billableSubscriptions).toBe(2)
  })
})
