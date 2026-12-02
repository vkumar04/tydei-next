import type Stripe from "stripe"
import { prisma } from "@/lib/db"
import { stripeSearchLiteral } from "@/lib/billing/stripe-customer"

export const BILLING_SUSPENDED = "billing_suspended"

export type BillingAction = "grant" | "end"

const ACCESS_GRANTING: ReadonlySet<Stripe.Subscription.Status> = new Set(["active", "trialing"])
const ACCESS_ENDING: ReadonlySet<Stripe.Subscription.Status> = new Set([
  "canceled",
  "unpaid",
  "incomplete_expired",
])
const LIVE_SUBSCRIPTION: ReadonlySet<Stripe.Subscription.Status> = new Set([
  "active",
  "trialing",
  "past_due",
])

export function billingActionForSubscription(
  status: Stripe.Subscription.Status,
): BillingAction | null {
  if (ACCESS_GRANTING.has(status)) return "grant"
  if (ACCESS_ENDING.has(status)) return "end"
  return null
}

export function nextFacilityStatus(current: string, action: BillingAction): string | null {
  if (action === "grant") return current === BILLING_SUSPENDED ? "active" : null
  return current === "active" ? BILLING_SUSPENDED : null
}

function customerIdOf(sub: Stripe.Subscription): string | null {
  const { customer } = sub
  if (!customer) return null
  return typeof customer === "string" ? customer : customer.id
}

function belongsToOrg(candidate: Stripe.Subscription, orgId: string): boolean {
  const owner = candidate.metadata?.organizationId
  return !owner || owner === orgId
}

export async function orgHasOtherLiveSubscription(
  stripe: Stripe,
  orgId: string,
  sub: Stripe.Subscription,
): Promise<boolean> {
  const isOtherLive = (candidate: Stripe.Subscription) =>
    candidate.id !== sub.id && LIVE_SUBSCRIPTION.has(candidate.status)

  const customerId = customerIdOf(sub)
  if (customerId) {
    const listed = await stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
    })
    if (listed.data.some((c) => isOtherLive(c) && belongsToOrg(c, orgId))) return true
  }

  const searched = await stripe.subscriptions.search({
    query: `metadata["organizationId"]:${stripeSearchLiteral(orgId)}`,
    limit: 100,
  })
  return searched.data.some(isOtherLive)
}

async function applyBillingAction(
  stripe: Stripe,
  sub: Stripe.Subscription,
  action: BillingAction | null,
  eventType: string,
) {
  const orgId = sub.metadata?.organizationId
  if (!orgId || action === null) return
  const facility = await prisma.facility.findFirst({
    where: { organizationId: orgId },
    select: { id: true, status: true },
  })
  if (!facility) return
  const next = nextFacilityStatus(facility.status, action)
  if (next === null) return

  if (action === "end") {
    try {
      if (await orgHasOtherLiveSubscription(stripe, orgId, sub)) {
        console.info("[Stripe Webhook] another live subscription keeps facility access", {
          facilityId: facility.id,
          subscriptionId: sub.id,
          eventType,
        })
        return
      }
    } catch (err) {
      console.error("[Stripe Webhook] could not check for another live subscription; facility status unchanged, Stripe will retry", err, {
        facilityId: facility.id,
        subscriptionId: sub.id,
        eventType,
      })
      throw err
    }
  }

  if (action === "grant") {
    const current = await stripe.subscriptions.retrieve(sub.id)
    if (!ACCESS_GRANTING.has(current.status)) {
      console.info("[Stripe Webhook] stale grant event ignored; subscription is no longer live", {
        facilityId: facility.id,
        subscriptionId: sub.id,
        currentStatus: current.status,
        eventType,
      })
      return
    }
  }

  await prisma.facility.update({ where: { id: facility.id }, data: { status: next } })
  console.info("[Stripe Webhook] facility status changed by billing", {
    facilityId: facility.id,
    from: facility.status,
    to: next,
    subscriptionId: sub.id,
    subscriptionStatus: sub.status,
    eventType,
  })
}

export async function handleStripeWebhook(event: Stripe.Event, stripe: Stripe) {
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription
      await applyBillingAction(stripe, sub, billingActionForSubscription(sub.status), event.type)
      console.info(`[Stripe Webhook] Subscription ${event.type}: ${sub.id} (${sub.status})`)
      break
    }
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription
      await applyBillingAction(stripe, sub, "end", event.type)
      console.info(`[Stripe Webhook] Subscription cancelled: ${sub.id}`)
      break
    }
    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice
      console.info(`[Stripe Webhook] Invoice paid: ${invoice.id}`)
      break
    }
    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice
      console.info(`[Stripe Webhook] Payment failed: ${invoice.id}`)
      break
    }
    default:
      console.info(`[Stripe Webhook] Unhandled event: ${event.type}`)
  }
}
