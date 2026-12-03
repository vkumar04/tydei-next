import type Stripe from "stripe"

export function stripeSearchLiteral(value: string): string {
  return `"${value.replace(/["\\]/g, "\\$&")}"`
}

export function belongsToOrg(
  candidate: Pick<Stripe.Subscription, "metadata">,
  orgId: string,
): boolean {
  const owner = candidate.metadata?.organizationId
  return !owner || owner === orgId
}

function customerIdOf(customer: string | Stripe.Customer | Stripe.DeletedCustomer): string {
  return typeof customer === "string" ? customer : customer.id
}

export interface OrgStripeCustomer {
  customerId: string
  taggedToOrg: boolean
}

export function pickOrgCustomer(
  customers: readonly Pick<Stripe.Customer, "id" | "created">[],
): Pick<Stripe.Customer, "id" | "created"> | null {
  if (customers.length === 0) return null
  return [...customers].sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))[0]
}

export async function resolveOrgStripeCustomer(
  stripe: Stripe,
  organizationId: string,
): Promise<OrgStripeCustomer | null> {
  const query = `metadata["organizationId"]:${stripeSearchLiteral(organizationId)}`
  const customers = await stripe.customers.search({ query, limit: 10 })
  const picked = pickOrgCustomer(customers.data)
  if (picked) {
    if (customers.data.length > 1) {
      console.warn("[resolveOrgStripeCustomer] several Stripe customers carry this organization", {
        organizationId,
        customerIds: customers.data.map((c) => c.id),
        using: picked.id,
      })
    }
    return { customerId: picked.id, taggedToOrg: true }
  }

  const subscriptions = await stripe.subscriptions.search({ query, limit: 1 })
  if (subscriptions.data.length > 0) {
    return { customerId: customerIdOf(subscriptions.data[0].customer), taggedToOrg: false }
  }

  return null
}

export async function findOrgStripeCustomerId(
  stripe: Stripe,
  organizationId: string,
): Promise<string | null> {
  return (await resolveOrgStripeCustomer(stripe, organizationId))?.customerId ?? null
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
