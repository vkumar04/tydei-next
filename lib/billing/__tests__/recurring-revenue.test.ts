import { describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"
import {
  loadRecurringRevenue,
  subscriptionMonthlyAmount,
  summarizeRecurringRevenue,
} from "../recurring-revenue"

function item(
  unitAmount: number | null,
  interval: Stripe.Price.Recurring.Interval,
  overrides: { intervalCount?: number; quantity?: number } = {},
): Stripe.SubscriptionItem {
  return {
    id: `si_${interval}_${unitAmount}`,
    quantity: overrides.quantity ?? 1,
    price: {
      unit_amount: unitAmount,
      recurring: { interval, interval_count: overrides.intervalCount ?? 1 },
    },
  } as unknown as Stripe.SubscriptionItem
}

function subscription(
  status: Stripe.Subscription.Status,
  items: Stripe.SubscriptionItem[],
): Stripe.Subscription {
  return { id: `sub_${status}`, status, items: { data: items } } as unknown as Stripe.Subscription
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

describe("summarizeRecurringRevenue", () => {
  it("derives MRR, count and ARPA from the same set of active subscriptions", () => {
    const summary = summarizeRecurringRevenue([
      subscription("active", [item(49_900, "month")]),
      subscription("active", [item(99_900, "month")]),
      subscription("canceled", [item(49_900, "month")]),
      subscription("trialing", [item(49_900, "month")]),
    ])
    expect(summary).toEqual({ mrr: 1_498, activeSubscriptions: 2, avgRevenuePerAccount: 749 })
  })

  it("reports zero MRR when there are no active subscriptions, regardless of facility count", () => {
    expect(summarizeRecurringRevenue([])).toEqual({
      mrr: 0,
      activeSubscriptions: 0,
      avgRevenuePerAccount: 0,
    })
  })
})

describe("loadRecurringRevenue", () => {
  it("pages through every active subscription", async () => {
    const autoPagingToArray = vi.fn(async () => [subscription("active", [item(49_900, "month")])])
    const list = vi.fn(() => ({ autoPagingToArray }))
    const stripe = { subscriptions: { list } } as unknown as Stripe
    const summary = await loadRecurringRevenue(stripe)
    expect(list).toHaveBeenCalledWith({ status: "active", limit: 100 })
    expect(summary.mrr).toBe(499)
  })
})
