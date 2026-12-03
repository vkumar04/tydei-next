import "server-only"
import Stripe from "stripe"

let client: Stripe | null = null

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) {
    throw new Error("Stripe not configured: STRIPE_SECRET_KEY missing")
  }
  if (!client) {
    client = new Stripe(key, { typescript: true })
  }
  return client
}
