import { describe, expect, it, vi, beforeEach } from "vitest"

const { tx, transaction, orgFindUnique, facilityFindUnique, creditFindFirst, logAudit, stripe } = vi.hoisted(() => {
  const tx = {
    facility: { findUnique: vi.fn() },
    vendor: { findUnique: vi.fn() },
    aICredit: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    $executeRaw: vi.fn(async () => 0),
  }
  const stripe = {
    customers: { search: vi.fn(), create: vi.fn() },
    subscriptions: { search: vi.fn(), cancel: vi.fn() },
    checkout: { sessions: { create: vi.fn() } },
    billingPortal: { sessions: { create: vi.fn() } },
    invoices: { list: vi.fn() },
  }
  return {
    tx,
    transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    orgFindUnique: vi.fn(),
    facilityFindUnique: vi.fn(),
    creditFindFirst: vi.fn(),
    logAudit: vi.fn(),
    stripe,
  }
})

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ user: { id: "admin-1" } }),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: transaction,
    organization: { findUnique: orgFindUnique },
    facility: { findUnique: facilityFindUnique },
    aICredit: { findFirst: creditFindFirst },
  },
}))
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("@/lib/site-url", () => ({ appUrl: "https://app.test" }))
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripe }))

import {
  cancelSubscription,
  createBillingPortalSession,
  createCheckoutSession,
  exportStripeInvoices,
  getAICreditTierForAdmin,
  getStripeInvoicePage,
  getStripeInvoiceSummary,
  updateAICreditTier,
} from "@/lib/actions/admin/billing"

const CURRENT_PERIOD = {
  billingPeriodStart: new Date("2026-12-01T00:00:00Z"),
  billingPeriodEnd: new Date("2999-12-31T00:00:00Z"),
}

const ORG = {
  id: "org-1",
  name: "lighthouse",
  facility: { id: "f-1", name: "Lighthouse Surgical Center" },
  vendor: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  tx.facility.findUnique.mockResolvedValue({ id: "f-1" })
  tx.vendor.findUnique.mockResolvedValue({ id: "v-1" })
  tx.aICredit.findFirst.mockResolvedValue(null)
  tx.aICredit.create.mockResolvedValue({ id: "cr-new" })
  orgFindUnique.mockResolvedValue(ORG)
  facilityFindUnique.mockResolvedValue({ id: "f-1", organizationId: "org-1" })
  stripe.customers.search.mockResolvedValue({ data: [] })
  stripe.subscriptions.search.mockResolvedValue({ data: [] })
  stripe.customers.create.mockResolvedValue({ id: "cus_new" })
  stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://checkout.test" })
  stripe.billingPortal.sessions.create.mockResolvedValue({ url: "https://portal.test" })
})

describe("getAICreditTierForAdmin", () => {
  it("reports the stored allowance against the tier limit", async () => {
    creditFindFirst.mockResolvedValue({
      tierId: "enterprise",
      monthlyCredits: 1_000_000,
      usedCredits: 406,
      billingPeriodStart: new Date("2026-06-01T00:00:00Z"),
      billingPeriodEnd: new Date("2026-06-30T00:00:00Z"),
    })
    expect(await getAICreditTierForAdmin({ entityId: "f-1", entityType: "facility" })).toEqual({
      tierId: "enterprise",
      monthlyCredits: 1_000_000,
      usedCredits: 406,
      tierLimit: 5000,
      overLimit: true,
      billingPeriodStart: "2026-06-01",
      billingPeriodEnd: "2026-06-30",
    })
    expect(creditFindFirst.mock.calls[0][0].where).toEqual({ facilityId: "f-1" })
  })

  it("returns null when the tenant has no credit account", async () => {
    creditFindFirst.mockResolvedValue(null)
    expect(await getAICreditTierForAdmin({ entityId: "v-1", entityType: "vendor" })).toBeNull()
    expect(creditFindFirst.mock.calls[0][0].where).toEqual({ vendorId: "v-1" })
  })
})

describe("updateAICreditTier", () => {
  it("rejects an unknown tier instead of writing it", async () => {
    const result = await updateAICreditTier({
      entityId: "f-1",
      entityType: "facility",
      tierId: "gold" as never,
    })
    expect(result.ok).toBe(false)
    expect(transaction).not.toHaveBeenCalled()
  })

  it("creates the credit row when none exists instead of silently doing nothing", async () => {
    const result = await updateAICreditTier({
      entityId: "f-1",
      entityType: "facility",
      tierId: "professional",
    })
    expect(result).toEqual({
      ok: true,
      data: { creditId: "cr-new", tierId: "professional", monthlyCredits: 2000 },
    })
    const data = tx.aICredit.create.mock.calls[0][0].data
    expect(data).toMatchObject({ facilityId: "f-1", usedCredits: 0 })
    expect(data.monthlyCredits).toBeLessThanOrEqual(5000)
    expect(data.billingPeriodStart).toBeInstanceOf(Date)
    expect(tx.aICredit.update).toHaveBeenCalledWith({
      where: { id: "cr-new" },
      data: { tierId: "professional", monthlyCredits: 2000 },
    })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai_credit.tier_updated",
        entityType: "facility",
        entityId: "f-1",
        metadata: expect.objectContaining({
          created: true,
          from: null,
          to: { tierId: "professional", monthlyCredits: 2000 },
        }),
      }),
    )
  })

  it("updates the latest credit row and records the previous tier", async () => {
    tx.aICredit.findFirst.mockResolvedValue({
      id: "cr-1",
      tierId: "starter",
      monthlyCredits: 500,
      ...CURRENT_PERIOD,
    })
    await updateAICreditTier({ entityId: "v-1", entityType: "vendor", tierId: "enterprise" })
    expect(tx.aICredit.findFirst.mock.calls[0][0].where).toEqual({ vendorId: "v-1" })
    expect(tx.aICredit.update).toHaveBeenCalledWith({
      where: { id: "cr-1" },
      data: { tierId: "enterprise", monthlyCredits: 5000 },
    })
    expect(logAudit.mock.calls[0][0].metadata.from).toEqual({ tierId: "starter", monthlyCredits: 500 })
  })

  it("starts a new period row when the newest one has ended, and records the old one as previous", async () => {
    tx.aICredit.findFirst.mockResolvedValue({
      id: "cr-june",
      tierId: "enterprise",
      monthlyCredits: 1_000_000,
      billingPeriodStart: new Date("2020-06-01T00:00:00Z"),
      billingPeriodEnd: new Date("2020-06-30T00:00:00Z"),
    })
    tx.aICredit.create.mockResolvedValue({ id: "cr-now" })
    const result = await updateAICreditTier({
      entityId: "f-1",
      entityType: "facility",
      tierId: "enterprise",
    })
    expect(result).toEqual({
      ok: true,
      data: { creditId: "cr-now", tierId: "enterprise", monthlyCredits: 5000 },
    })
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1)
    expect(tx.aICredit.create.mock.calls[0][0].data).toMatchObject({
      facilityId: "f-1",
      tierId: "enterprise",
      monthlyCredits: 5000,
    })
    expect(logAudit.mock.calls[0][0].metadata).toMatchObject({
      created: true,
      from: { tierId: "enterprise", monthlyCredits: 1_000_000 },
      to: { tierId: "enterprise", monthlyCredits: 5000 },
    })
  })

  it("re-applying the same tier brings an over-granted allowance back to the limit", async () => {
    tx.aICredit.findFirst.mockResolvedValue({
      id: "cr-lsc",
      tierId: "enterprise",
      monthlyCredits: 1_000_000,
      ...CURRENT_PERIOD,
    })
    const result = await updateAICreditTier({
      entityId: "f-1",
      entityType: "facility",
      tierId: "enterprise",
    })
    expect(result).toEqual({
      ok: true,
      data: { creditId: "cr-lsc", tierId: "enterprise", monthlyCredits: 5000 },
    })
    expect(tx.aICredit.update).toHaveBeenCalledWith({
      where: { id: "cr-lsc" },
      data: { tierId: "enterprise", monthlyCredits: 5000 },
    })
    expect(logAudit.mock.calls[0][0].metadata).toMatchObject({
      from: { tierId: "enterprise", monthlyCredits: 1_000_000 },
      to: { tierId: "enterprise", monthlyCredits: 5000 },
    })
  })

  it("errors clearly when the tenant does not exist", async () => {
    tx.facility.findUnique.mockResolvedValue(null)
    const result = await updateAICreditTier({
      entityId: "gone",
      entityType: "facility",
      tierId: "starter",
    })
    expect(result).toMatchObject({ ok: false, error: "The facility to update was not found" })
  })
})

describe("createCheckoutSession", () => {
  it("rejects an organization that does not exist", async () => {
    orgFindUnique.mockResolvedValue(null)
    const result = await createCheckoutSession({ priceId: "price_123", organizationId: "nope" })
    expect(result).toMatchObject({ ok: false, error: "Organization not found" })
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled()
  })

  it("rejects a malformed price id", async () => {
    const result = await createCheckoutSession({ priceId: "prod_1", organizationId: "org-1" })
    expect(result.ok).toBe(false)
  })

  it("reuses an existing customer and stamps the subscription with the organization", async () => {
    stripe.customers.search.mockResolvedValue({ data: [{ id: "cus_existing" }] })
    const result = await createCheckoutSession({ priceId: "price_123", organizationId: "org-1" })
    expect(result).toEqual({ ok: true, data: { url: "https://checkout.test" } })
    expect(stripe.customers.create).not.toHaveBeenCalled()
    const args = stripe.checkout.sessions.create.mock.calls[0][0]
    expect(args.customer).toBe("cus_existing")
    expect(args.subscription_data.metadata).toEqual({ organizationId: "org-1", facilityId: "f-1" })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "billing.checkout_session_created", entityId: "org-1" }),
    )
  })

  it("creates one customer idempotently when none exists", async () => {
    await createCheckoutSession({ priceId: "price_123", organizationId: "org-1" })
    expect(stripe.customers.create).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ organizationId: "org-1" }) }),
      { idempotencyKey: "org-customer-org-1" },
    )
  })

  it("returns an error instead of a null URL", async () => {
    stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: null })
    const result = await createCheckoutSession({ priceId: "price_123", organizationId: "org-1" })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/checkout URL/) })
    expect(logAudit).not.toHaveBeenCalled()
  })
})

describe("createBillingPortalSession", () => {
  it("finds the customer through a subscription search, not the first 100 subscriptions", async () => {
    stripe.subscriptions.search.mockResolvedValue({ data: [{ customer: "cus_from_sub" }] })
    const result = await createBillingPortalSession({ facilityId: "f-1" })
    expect(result).toEqual({ ok: true, data: { url: "https://portal.test" } })
    expect(stripe.subscriptions.search).toHaveBeenCalledWith({
      query: 'metadata["organizationId"]:"org-1"',
      limit: 1,
    })
    expect(stripe.customers.create).not.toHaveBeenCalled()
    expect(stripe.billingPortal.sessions.create.mock.calls[0][0].customer).toBe("cus_from_sub")
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "billing.portal_session_created", entityId: "f-1" }),
    )
  })

  it("reports a facility without an organization", async () => {
    facilityFindUnique.mockResolvedValue({ id: "f-1", organizationId: null })
    const result = await createBillingPortalSession({ facilityId: "f-1" })
    expect(result).toMatchObject({ ok: false, error: "Facility is not linked to an organization" })
  })
})

describe("cancelSubscription", () => {
  it("validates the id and audits the cancellation", async () => {
    stripe.subscriptions.cancel.mockResolvedValue({
      id: "sub_1",
      status: "canceled",
      metadata: { organizationId: "org-1" },
      customer: "cus_1",
    })
    const result = await cancelSubscription("sub_1")
    expect(result).toEqual({ ok: true, data: { id: "sub_1", status: "canceled" } })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "billing.subscription_cancelled",
        entityId: "sub_1",
        metadata: { status: "canceled", organizationId: "org-1", customerId: "cus_1" },
      }),
    )
  })

  it("refuses a malformed id without calling Stripe", async () => {
    const result = await cancelSubscription("../customers")
    expect(result.ok).toBe(false)
    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled()
  })
})

describe("Stripe invoice reads", () => {
  function invoice(i: number, overrides: Record<string, unknown> = {}) {
    return {
      id: `in_${i}`,
      status: "paid",
      amount_due: 100,
      amount_paid: 100,
      amount_remaining: 0,
      created: 1_770_000_000,
      period_start: 0,
      period_end: 0,
      ...overrides,
    }
  }

  function iterable(n: number, overrides: Record<string, unknown> = {}) {
    let pulled = 0
    return {
      get pulled() {
        return pulled
      },
      async *[Symbol.asyncIterator]() {
        for (let i = 0; i < n; i++) {
          pulled++
          yield invoice(i, overrides)
        }
      },
    }
  }

  it("the page view makes one bounded Stripe call and returns a cursor", async () => {
    stripe.invoices.list.mockResolvedValue({
      data: Array.from({ length: 25 }, (_, i) => invoice(i)),
      has_more: true,
    })
    const res = await getStripeInvoicePage()
    expect(stripe.invoices.list).toHaveBeenCalledTimes(1)
    expect(stripe.invoices.list).toHaveBeenCalledWith({ limit: 25 })
    expect(res.invoices).toHaveLength(25)
    expect(res.hasMore).toBe(true)
    expect(res.nextCursor).toBe("in_24")
  })

  it("load more passes the cursor as starting_after", async () => {
    stripe.invoices.list.mockResolvedValue({ data: [invoice(30)], has_more: false })
    const res = await getStripeInvoicePage({ startingAfter: "in_24" })
    expect(stripe.invoices.list).toHaveBeenCalledWith({ limit: 25, starting_after: "in_24" })
    expect(res.hasMore).toBe(false)
    expect(res.nextCursor).toBeNull()
  })

  it("refuses a malformed cursor without calling Stripe", async () => {
    await expect(getStripeInvoicePage({ startingAfter: "../x" })).rejects.toThrow()
    expect(stripe.invoices.list).not.toHaveBeenCalled()
  })

  it("the summary walks only open, uncollectible and recent paid invoices", async () => {
    stripe.invoices.list.mockImplementation((params: { status?: string }) => {
      if (params.status === "open") return iterable(2, { status: "open", amount_remaining: 5_000 })
      if (params.status === "uncollectible")
        return iterable(1, { status: "uncollectible", amount_remaining: 700 })
      return iterable(3, { status: "paid", amount_paid: 1_000 })
    })
    const res = await getStripeInvoiceSummary()
    const calls = stripe.invoices.list.mock.calls.map((c) => c[0])
    expect(calls).toHaveLength(3)
    expect(calls).toContainEqual({ status: "open", limit: 100 })
    expect(calls).toContainEqual({ status: "uncollectible", limit: 100 })
    const paidCall = calls.find((c: { status?: string }) => c.status === "paid")
    expect(paidCall.created.gte).toBeGreaterThan(0)
    expect(calls.every((c: { status?: string }) => c.status !== undefined)).toBe(true)
    expect(res).toEqual({
      paid: 30,
      pending: 100,
      overdue: 7,
      outstanding: 107,
      paidWindowDays: 30,
      truncated: false,
      cap: 10_000,
    })
  })

  it("the export reads every invoice below the cap and says it is complete", async () => {
    stripe.invoices.list.mockReturnValue(iterable(1_500))
    const res = await exportStripeInvoices()
    expect(res.invoices).toHaveLength(1_500)
    expect(res.total).toBe(1_500)
    expect(res.truncated).toBe(false)
  })

  it("the export flags truncation at the cap instead of stopping silently", async () => {
    const source = iterable(10_001)
    stripe.invoices.list.mockReturnValue(source)
    const res = await exportStripeInvoices()
    expect(res.invoices).toHaveLength(10_000)
    expect(res.truncated).toBe(true)
    expect(res.cap).toBe(10_000)
  })
})
