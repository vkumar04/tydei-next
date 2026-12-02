import { describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"
import { countOrgOpenSubscriptions } from "@/lib/billing/stripe-customer"

function stripeWith(statuses: Stripe.Subscription.Status[]) {
  const data = statuses.map((status, i) => ({ id: `sub_${i}`, status, customer: "cus_1" }))
  return {
    subscriptions: {
      search: vi.fn(async () => ({ data })),
      list: vi.fn(async () => ({ data })),
    },
    customers: { search: vi.fn(async () => ({ data: [] })) },
  } as unknown as Stripe
}

describe("countOrgOpenSubscriptions", () => {
  it("counts a paused subscription as open so a tenant with one can't be deleted", async () => {
    expect(await countOrgOpenSubscriptions(stripeWith(["paused"]), "org-1")).toBe(1)
  })

  it("does not count ended subscriptions", async () => {
    expect(await countOrgOpenSubscriptions(stripeWith(["canceled", "incomplete_expired"]), "org-1")).toBe(0)
  })
})
