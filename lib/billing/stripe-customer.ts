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
