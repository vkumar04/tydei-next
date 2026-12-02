import type Stripe from "stripe"

export function stripeSearchLiteral(value: string): string {
  return `"${value.replace(/["\\]/g, "\\$&")}"`
}

function customerIdOf(customer: string | Stripe.Customer | Stripe.DeletedCustomer): string {
  return typeof customer === "string" ? customer : customer.id
}

export async function findOrgStripeCustomerId(
  stripe: Stripe,
  organizationId: string,
): Promise<string | null> {
  const query = `metadata["organizationId"]:${stripeSearchLiteral(organizationId)}`
  const customers = await stripe.customers.search({ query, limit: 1 })
  if (customers.data.length > 0) return customers.data[0].id

  const subscriptions = await stripe.subscriptions.search({ query, limit: 1 })
  if (subscriptions.data.length > 0) return customerIdOf(subscriptions.data[0].customer)

  return null
}

const OPEN_SUBSCRIPTION: ReadonlySet<Stripe.Subscription.Status> = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "incomplete",
  "paused",
])

export async function countOrgOpenSubscriptions(
  stripe: Stripe,
  organizationId: string,
): Promise<number> {
  const open = new Set<string>()
  const query = `metadata["organizationId"]:${stripeSearchLiteral(organizationId)}`
  const searched = await stripe.subscriptions.search({ query, limit: 100 })
  for (const sub of searched.data) if (OPEN_SUBSCRIPTION.has(sub.status)) open.add(sub.id)

  const customerId = await findOrgStripeCustomerId(stripe, organizationId)
  if (customerId) {
    const listed = await stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
    })
    for (const sub of listed.data) if (OPEN_SUBSCRIPTION.has(sub.status)) open.add(sub.id)
  }
  return open.size
}

export async function findOrCreateOrgStripeCustomer(
  stripe: Stripe,
  org: { organizationId: string; name: string; metadata?: Record<string, string> },
): Promise<{ customerId: string; created: boolean }> {
  const existing = await findOrgStripeCustomerId(stripe, org.organizationId)
  if (existing) return { customerId: existing, created: false }

  const customer = await stripe.customers.create(
    {
      name: org.name,
      metadata: { ...org.metadata, organizationId: org.organizationId },
    },
    { idempotencyKey: `org-customer-${org.organizationId}` },
  )
  return { customerId: customer.id, created: true }
}
