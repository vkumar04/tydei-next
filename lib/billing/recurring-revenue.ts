import type Stripe from "stripe"

export interface RecurringRevenueSummary {
  mrr: number
  activeSubscriptions: number
  avgRevenuePerAccount: number
}

const MONTHS_PER_INTERVAL: Record<Stripe.Price.Recurring.Interval, number> = {
  day: 12 / 365,
  week: 12 / 52,
  month: 1,
  year: 12,
}

export function subscriptionItemMonthlyAmount(item: Stripe.SubscriptionItem): number {
  const price = item.price
  const recurring = price?.recurring
  if (!recurring || price.unit_amount == null) return 0
  const months = MONTHS_PER_INTERVAL[recurring.interval] * (recurring.interval_count || 1)
  const quantity = item.quantity ?? 1
  return (price.unit_amount * quantity) / 100 / months
}

export function subscriptionMonthlyAmount(sub: Stripe.Subscription): number {
  return sub.items.data.reduce((sum, item) => sum + subscriptionItemMonthlyAmount(item), 0)
}

export function summarizeRecurringRevenue(
  subscriptions: readonly Stripe.Subscription[],
): RecurringRevenueSummary {
  const active = subscriptions.filter((s) => s.status === "active")
  const mrr =
    Math.round(active.reduce((sum, s) => sum + subscriptionMonthlyAmount(s), 0) * 100) / 100
  return {
    mrr,
    activeSubscriptions: active.length,
    avgRevenuePerAccount: active.length > 0 ? mrr / active.length : 0,
  }
}

export async function loadRecurringRevenue(stripe: Stripe): Promise<RecurringRevenueSummary> {
  const subscriptions = await stripe.subscriptions
    .list({ status: "active", limit: 100 })
    .autoPagingToArray({ limit: 10_000 })
  return summarizeRecurringRevenue(subscriptions)
}
