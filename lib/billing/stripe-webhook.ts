import type Stripe from "stripe"
import { prisma } from "@/lib/db"

export async function handleStripeWebhook(event: Stripe.Event) {
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription
      const orgId = sub.metadata?.organizationId
      if (orgId) {
        const facility = await prisma.facility.findFirst({
          where: { organizationId: orgId },
        })
        if (facility) {
          await prisma.facility.update({
            where: { id: facility.id },
            data: { status: sub.status === "active" ? "active" : "inactive" },
          })
        }
      }
      console.info(`[Stripe Webhook] Subscription ${event.type}: ${sub.id} (${sub.status})`)
      break
    }
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription
      const orgId = sub.metadata?.organizationId
      if (orgId) {
        const facility = await prisma.facility.findFirst({
          where: { organizationId: orgId },
        })
        if (facility) {
          await prisma.facility.update({
            where: { id: facility.id },
            data: { status: "inactive" },
          })
        }
      }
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
