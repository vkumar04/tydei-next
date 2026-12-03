import type Stripe from "stripe"

export const PLATFORM_CURRENCY = "usd"

export const BILLABLE_SUBSCRIPTION_STATUSES: readonly Stripe.Subscription.Status[] = [
  "active",
  "past_due",
]

export interface CurrencyRecurringRevenue {
  currency: string
  mrr: number
  subscriptions: number
}

export interface RecurringRevenueSummary {
  currency: string
  mrr: number
  billableSubscriptions: number
  activeSubscriptions: number
  pastDueSubscriptions: number
  trialingSubscriptions: number
  avgRevenuePerAccount: number
  otherCurrencies: CurrencyRecurringRevenue[]
  otherCurrencySubscriptions: number
  unpricedItems: number
}

export type CouponLookup = ReadonlyMap<string, Stripe.Coupon>

const MONTHS_PER_INTERVAL: Record<Stripe.Price.Recurring.Interval, number> = {
  day: 12 / 365,
  week: 12 / 52,
  month: 1,
  year: 12,
}

function intervalMonths(recurring: Stripe.Price.Recurring): number {
  return MONTHS_PER_INTERVAL[recurring.interval] * (recurring.interval_count || 1)
}

export function isFlatRecurringPrice(price: Stripe.Price | null | undefined): boolean {
  const recurring = price?.recurring
  if (!price || !recurring) return false
  if (price.billing_scheme === "tiered") return false
  if (recurring.usage_type === "metered") return false
  return price.unit_amount != null
}

function couponOf(
  discount: string | Stripe.Discount,
  coupons: CouponLookup,
): Stripe.Coupon | null {
  if (typeof discount === "string") return null
  const ref = discount.source?.coupon
  if (!ref) return null
  return typeof ref === "string" ? (coupons.get(ref) ?? null) : ref
}

function discountIsLive(discount: string | Stripe.Discount, nowSeconds: number): boolean {
  if (typeof discount === "string") return false
  return discount.end == null || discount.end > nowSeconds
}

function applyDiscounts(
  amount: number,
  months: number,
  currency: string,
  discounts: readonly (string | Stripe.Discount)[],
  coupons: CouponLookup,
  nowSeconds: number,
): number {
  let result = amount
  for (const discount of discounts) {
    if (!discountIsLive(discount, nowSeconds)) continue
    const coupon = couponOf(discount, coupons)
    if (!coupon || coupon.duration === "once") continue
    if (coupon.percent_off != null) {
      result *= 1 - coupon.percent_off / 100
    } else if (coupon.amount_off != null && coupon.currency?.toLowerCase() === currency) {
      result -= coupon.amount_off / 100 / months
    }
  }
  return Math.max(0, result)
}

export interface SubscriptionMonthly {
  amount: number
  unpricedItems: number
}

export function subscriptionMonthly(
  sub: Stripe.Subscription,
  coupons: CouponLookup = new Map(),
  nowSeconds: number = Math.floor(Date.now() / 1000),
): SubscriptionMonthly {
  const currency = (sub.currency ?? PLATFORM_CURRENCY).toLowerCase()
  let amount = 0
  let unpricedItems = 0
  let subscriptionMonths: number | null = null
  for (const item of sub.items.data) {
    const price = item.price
    if (!isFlatRecurringPrice(price) || !price.recurring || price.unit_amount == null) {
      unpricedItems += 1
      continue
    }
    const months = intervalMonths(price.recurring)
    subscriptionMonths ??= months
    const base = (price.unit_amount * (item.quantity ?? 1)) / 100 / months
    amount += applyDiscounts(base, months, currency, item.discounts ?? [], coupons, nowSeconds)
  }
  const subDiscounts = sub.discounts ?? []
  const customerDiscount =
    typeof sub.customer === "object" && sub.customer && !("deleted" in sub.customer && sub.customer.deleted)
      ? (sub.customer as Stripe.Customer).discount
      : null
  const discounts = subDiscounts.length > 0 ? subDiscounts : customerDiscount ? [customerDiscount] : []
  if (subscriptionMonths !== null) {
    amount = applyDiscounts(amount, subscriptionMonths, currency, discounts, coupons, nowSeconds)
  }
  return { amount, unpricedItems }
}

export function subscriptionMonthlyAmount(sub: Stripe.Subscription): number {
  return subscriptionMonthly(sub).amount
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function summarizeRecurringRevenue(
  subscriptions: readonly Stripe.Subscription[],
  coupons: CouponLookup = new Map(),
  nowSeconds: number = Math.floor(Date.now() / 1000),
): RecurringRevenueSummary {
  const byCurrency = new Map<
    string,
    { mrr: number; subscriptions: number; active: number; pastDue: number }
  >()
  let trialingSubscriptions = 0
  let unpricedItems = 0

  for (const sub of subscriptions) {
    if (sub.status === "trialing") trialingSubscriptions += 1
    if (!BILLABLE_SUBSCRIPTION_STATUSES.includes(sub.status)) continue
    const monthly = subscriptionMonthly(sub, coupons, nowSeconds)
    unpricedItems += monthly.unpricedItems
    const currency = (sub.currency ?? PLATFORM_CURRENCY).toLowerCase()
    const bucket = byCurrency.get(currency) ?? { mrr: 0, subscriptions: 0, active: 0, pastDue: 0 }
    bucket.mrr += monthly.amount
    bucket.subscriptions += 1
    if (sub.status === "active") bucket.active += 1
    else bucket.pastDue += 1
    byCurrency.set(currency, bucket)
  }

  const platform = byCurrency.get(PLATFORM_CURRENCY) ?? {
    mrr: 0,
    subscriptions: 0,
    active: 0,
    pastDue: 0,
  }
  const mrr = round2(platform.mrr)
  const otherCurrencies = [...byCurrency.entries()]
    .filter(([currency]) => currency !== PLATFORM_CURRENCY)
    .map(([currency, b]) => ({ currency, mrr: round2(b.mrr), subscriptions: b.subscriptions }))
    .sort((a, b) => a.currency.localeCompare(b.currency))

  return {
    currency: PLATFORM_CURRENCY,
    mrr,
    billableSubscriptions: platform.subscriptions,
    activeSubscriptions: platform.active,
    pastDueSubscriptions: platform.pastDue,
    trialingSubscriptions,
    avgRevenuePerAccount: platform.subscriptions > 0 ? round2(mrr / platform.subscriptions) : 0,
    otherCurrencies,
    otherCurrencySubscriptions: otherCurrencies.reduce((n, c) => n + c.subscriptions, 0),
    unpricedItems,
  }
}

function unresolvedCouponIds(subscriptions: readonly Stripe.Subscription[]): Set<string> {
  const ids = new Set<string>()
  const visit = (discount: string | Stripe.Discount | null | undefined) => {
    if (!discount || typeof discount === "string") return
    const ref = discount.source?.coupon
    if (typeof ref === "string") ids.add(ref)
  }
  for (const sub of subscriptions) {
    for (const d of sub.discounts ?? []) visit(d)
    for (const item of sub.items.data) for (const d of item.discounts ?? []) visit(d)
    if (typeof sub.customer === "object" && sub.customer && !("deleted" in sub.customer && sub.customer.deleted)) {
      visit((sub.customer as Stripe.Customer).discount)
    }
  }
  return ids
}

export const SUBSCRIPTION_DISCOUNT_EXPAND = [
  "data.discounts",
  "data.customer",
  "data.items.data.discounts",
] as const

export async function loadSubscriptionCoupons(
  stripe: Stripe,
  subscriptions: readonly Stripe.Subscription[],
): Promise<Map<string, Stripe.Coupon>> {
  const coupons = new Map<string, Stripe.Coupon>()
  for (const id of unresolvedCouponIds(subscriptions)) {
    coupons.set(id, await stripe.coupons.retrieve(id))
  }
  return coupons
}

export async function loadRecurringRevenue(stripe: Stripe): Promise<RecurringRevenueSummary> {
  const subscriptions = await stripe.subscriptions
    .list({ limit: 100, expand: [...SUBSCRIPTION_DISCOUNT_EXPAND] })
    .autoPagingToArray({ limit: 10_000 })
  const coupons = await loadSubscriptionCoupons(stripe, subscriptions)
  return summarizeRecurringRevenue(subscriptions, coupons)
}
