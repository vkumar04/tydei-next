import type Stripe from "stripe"
import { prisma } from "@/lib/db"

export type BillingFacilityStatus = "active" | "inactive"

const ACCESS_GRANTING: ReadonlySet<Stripe.Subscription.Status> = new Set(["active", "trialing"])
const ACCESS_ENDING: ReadonlySet<Stripe.Subscription.Status> = new Set([
  "canceled",
  "unpaid",
  "incomplete_expired",
])

export function facilityStatusForSubscription(
  status: Stripe.Subscription.Status,
): BillingFacilityStatus | null {
  if (ACCESS_GRANTING.has(status)) return "active"
  if (ACCESS_ENDING.has(status)) return "inactive"
  return null
}

async function applyBillingStatus(
  sub: Stripe.Subscription,
  next: BillingFacilityStatus | null,
  eventType: string,
) {
  const orgId = sub.metadata?.organizationId
  if (!orgId || next === null) return
  const facility = await prisma.facility.findFirst({
    where: { organizationId: orgId },
    select: { id: true, status: true },
  })
  if (!facility || facility.status === next) return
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

export async function handleStripeWebhook(event: Stripe.Event) {
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription
      await applyBillingStatus(sub, facilityStatusForSubscription(sub.status), event.type)
      console.info(`[Stripe Webhook] Subscription ${event.type}: ${sub.id} (${sub.status})`)
      break
    }
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription
      await applyBillingStatus(sub, "inactive", event.type)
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
