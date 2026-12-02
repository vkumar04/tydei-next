import { NextResponse, type NextRequest } from "next/server"
import { getStripe } from "@/lib/stripe"
import type Stripe from "stripe"
import { handleStripeWebhook } from "@/lib/billing/stripe-webhook"
import { MB, MalformedBodyError, malformedBodyResponse, readTextWithin } from "@/lib/api/bounded-body"

const MAX_EVENT_BYTES = MB

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
  if (!webhookSecret) {
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 })
  }

  const signature = request.headers.get("stripe-signature")
  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 })
  }

  let body: string
  try {
    const read = await readTextWithin(request, MAX_EVENT_BYTES)
    if (!read.ok) return read.response
    body = read.value
  } catch (err) {
    if (err instanceof MalformedBodyError) return malformedBodyResponse(err)
    throw err
  }

  const stripe = getStripe()
  let event: Stripe.Event

  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 })
  }

  try {
    await handleStripeWebhook(event, stripe)
  } catch (err) {
    console.error("[stripe-webhook] handler failed; Stripe will retry", err, { eventId: event.id, type: event.type })
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
