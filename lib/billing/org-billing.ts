import type Stripe from "stripe"
import { findOrgStripeCustomerId } from "@/lib/billing/stripe-customer"
import { toStripeInvoiceRow, type StripeInvoiceRow } from "@/lib/billing/stripe-rows"
import { subscriptionMonthly } from "@/lib/billing/recurring-revenue"

export const ORG_BILLING_INVOICE_LIMIT = 12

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
      invoices: StripeInvoiceRow[]
    }

function productName(item: Stripe.SubscriptionItem): string | null {
  const product = item.price.product
  if (typeof product === "object" && product && !("deleted" in product && product.deleted)) {
    return (product as Stripe.Product).name
  }
  return item.price.nickname ?? null
}

export function summarizeSubscription(sub: Stripe.Subscription): OrgSubscriptionSummary {
  const items = sub.items.data
  const names = items.map(productName).filter((n): n is string => Boolean(n))
  const periodEnds = items
    .map((i) => i.current_period_end)
    .filter((n): n is number => typeof n === "number" && n > 0)
  const periodEnd = periodEnds.length > 0 ? Math.min(...periodEnds) : null
  return {
    id: sub.id,
    planName: names.length > 0 ? names.join(", ") : "Subscription",
    status: sub.status,
    monthlyAmount: subscriptionMonthly(sub).amount,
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
  const customerId = await findOrgStripeCustomerId(stripe, organizationId)
  if (!customerId) return { status: "no_customer" }

  const [subs, invoices, customer] = await Promise.all([
    stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 10,
      expand: ["data.items.data.price.product", "data.default_payment_method"],
    }),
    stripe.invoices.list({ customer: customerId, limit: ORG_BILLING_INVOICE_LIMIT }),
    stripe.customers.retrieve(customerId, {
      expand: ["invoice_settings.default_payment_method"],
    }),
  ])

  const live = subs.data.filter((s) => s.status !== "canceled" && s.status !== "incomplete_expired")
  const subscriptionCard = live.map((s) => cardOf(s.default_payment_method)).find(Boolean) ?? null
  const customerCard =
    "deleted" in customer && customer.deleted
      ? null
      : cardOf((customer as Stripe.Customer).invoice_settings?.default_payment_method)

  return {
    status: "ok",
    subscriptions: live.map(summarizeSubscription),
    paymentMethod: subscriptionCard ?? customerCard,
    invoices: invoices.data.map(toStripeInvoiceRow),
  }
}
