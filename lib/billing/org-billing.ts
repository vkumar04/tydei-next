import type Stripe from "stripe"
import { belongsToOrg, resolveOrgStripeCustomer } from "@/lib/billing/stripe-customer"
import { toVendorInvoiceRow, type VendorInvoiceRow } from "@/lib/billing/stripe-rows"
import {
  loadSubscriptionCoupons,
  SUBSCRIPTION_DISCOUNT_EXPAND,
  subscriptionMonthly,
  type CouponLookup,
} from "@/lib/billing/recurring-revenue"

export const ORG_BILLING_INVOICE_LIMIT = 12
const ORG_BILLING_SHARED_INVOICE_SCAN = 100

function invoiceSubscriptionId(inv: Stripe.Invoice): string | null {
  const sub = inv.parent?.subscription_details?.subscription
  if (!sub) return null
  return typeof sub === "string" ? sub : sub.id
}

export interface OrgSubscriptionSummary {
  id: string
  planName: string
  status: string
  monthlyAmount: number
  currency: string
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
}

export interface OrgPaymentMethodSummary {
  brand: string
  last4: string
  expMonth: number
  expYear: number
}

export type OrgBillingSnapshot =
  | { status: "not_configured" }
  | { status: "no_organization" }
  | { status: "no_customer" }
  | { status: "unavailable" }
  | {
      status: "ok"
      subscriptions: OrgSubscriptionSummary[]
      paymentMethod: OrgPaymentMethodSummary | null
      invoices: VendorInvoiceRow[]
    }

export type ProductNameLookup = ReadonlyMap<string, string>

function productIdOf(item: Stripe.SubscriptionItem): string | null {
  const product = item.price.product
  if (typeof product === "string") return product
  return product && typeof product === "object" ? product.id : null
}

function productName(item: Stripe.SubscriptionItem, names: ProductNameLookup): string | null {
  const id = productIdOf(item)
  return (id ? names.get(id) : undefined) ?? item.price.nickname ?? null
}

export function summarizeSubscription(
  sub: Stripe.Subscription,
  coupons: CouponLookup = new Map(),
  productNames: ProductNameLookup = new Map(),
): OrgSubscriptionSummary {
  const items = sub.items.data
  const names = items
    .map((i) => productName(i, productNames))
    .filter((n): n is string => Boolean(n))
  const periodEnds = items
    .map((i) => i.current_period_end)
    .filter((n): n is number => typeof n === "number" && n > 0)
  const periodEnd = periodEnds.length > 0 ? Math.min(...periodEnds) : null
  return {
    id: sub.id,
    planName: names.length > 0 ? names.join(", ") : "Subscription",
    status: sub.status,
    monthlyAmount: subscriptionMonthly(sub, coupons).amount,
    currency: (sub.currency ?? "usd").toUpperCase(),
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
  }
}

function cardOf(pm: string | Stripe.PaymentMethod | null | undefined): OrgPaymentMethodSummary | null {
  if (!pm || typeof pm === "string" || !pm.card) return null
  return {
    brand: pm.card.brand,
    last4: pm.card.last4,
    expMonth: pm.card.exp_month,
    expYear: pm.card.exp_year,
  }
}

export async function loadOrgBillingSnapshot(
  stripe: Stripe,
  organizationId: string,
): Promise<OrgBillingSnapshot> {
  const resolved = await resolveOrgStripeCustomer(stripe, organizationId)
  if (!resolved) return { status: "no_customer" }
  const { customerId, taggedToOrg } = resolved

  const [subs, invoices, customer] = await Promise.all([
    stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
      expand: [...SUBSCRIPTION_DISCOUNT_EXPAND, "data.default_payment_method"],
    }),
    stripe.invoices.list({
      customer: customerId,
      limit: taggedToOrg ? ORG_BILLING_INVOICE_LIMIT : ORG_BILLING_SHARED_INVOICE_SCAN,
    }),
    stripe.customers.retrieve(customerId, {
      expand: ["invoice_settings.default_payment_method"],
    }),
  ])

  const owned = subs.data.filter((s) =>
    taggedToOrg ? belongsToOrg(s, organizationId) : s.metadata?.organizationId === organizationId,
  )
  const ownedIds = new Set(owned.map((s) => s.id))
  const live = owned.filter((s) => s.status !== "canceled" && s.status !== "incomplete_expired")
  const productIds = Array.from(
    new Set(live.flatMap((s) => s.items.data.map(productIdOf)).filter((id): id is string => !!id)),
  )
  const [coupons, products] = await Promise.all([
    loadSubscriptionCoupons(stripe, live),
    Promise.all(productIds.map((id) => stripe.products.retrieve(id))),
  ])
  const productNames = new Map(products.map((p) => [p.id, p.name]))
  const subscriptionCard = live.map((s) => cardOf(s.default_payment_method)).find(Boolean) ?? null
  const customerCard =
    !taggedToOrg || ("deleted" in customer && customer.deleted)
      ? null
      : cardOf((customer as Stripe.Customer).invoice_settings?.default_payment_method)
  const ownInvoices = invoices.data
    .filter((inv) => {
      const subscriptionId = invoiceSubscriptionId(inv)
      if (subscriptionId) return ownedIds.has(subscriptionId)
      return taggedToOrg
    })
    .slice(0, ORG_BILLING_INVOICE_LIMIT)

  return {
    status: "ok",
    subscriptions: live.map((sub) => summarizeSubscription(sub, coupons, productNames)),
    paymentMethod: subscriptionCard ?? customerCard,
    invoices: ownInvoices.map(toVendorInvoiceRow),
  }
}
