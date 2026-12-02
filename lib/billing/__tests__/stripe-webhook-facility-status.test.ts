import { beforeEach, describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"

const { findFirstMock, updateMock } = vi.hoisted(() => ({
  findFirstMock: vi.fn(),
  updateMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { facility: { findFirst: findFirstMock, update: updateMock } },
}))

import {
  billingActionForSubscription,
  handleStripeWebhook,
  nextFacilityStatus,
} from "@/lib/billing/stripe-webhook"

const listMock = vi.fn()
const searchMock = vi.fn()
const retrieveMock = vi.fn()
const stripe = {
  subscriptions: { list: listMock, search: searchMock, retrieve: retrieveMock },
} as unknown as Stripe

function subEvent(type: string, status: Stripe.Subscription.Status, id = "sub_1"): Stripe.Event {
  return {
    type,
    data: {
      object: { id, status, customer: "cus_1", metadata: { organizationId: "org-1" } },
    },
  } as unknown as Stripe.Event
}

function subs(...rows: Array<{ id: string; status: Stripe.Subscription.Status; org?: string }>) {
  return {
    data: rows.map((r) => ({
      id: r.id,
      status: r.status,
      metadata: r.org ? { organizationId: r.org } : {},
    })),
  }
}

function facilityIs(status: string) {
  findFirstMock.mockResolvedValue({ id: "fac-1", status })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "info").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  facilityIs("active")
  listMock.mockResolvedValue(subs({ id: "sub_1", status: "canceled", org: "org-1" }))
  searchMock.mockResolvedValue(subs({ id: "sub_1", status: "canceled", org: "org-1" }))
  retrieveMock.mockImplementation(async (id: string) => ({ id, status: "active" }))
})

describe("billingActionForSubscription", () => {
  it("grants access for trialing and active subscriptions", () => {
    expect(billingActionForSubscription("active")).toBe("grant")
    expect(billingActionForSubscription("trialing")).toBe("grant")
  })

  it("ends access only for subscriptions that are over", () => {
    expect(billingActionForSubscription("canceled")).toBe("end")
    expect(billingActionForSubscription("unpaid")).toBe("end")
    expect(billingActionForSubscription("incomplete_expired")).toBe("end")
  })

  it("leaves incomplete, past_due and paused alone as a grace period", () => {
    expect(billingActionForSubscription("past_due")).toBeNull()
    expect(billingActionForSubscription("incomplete")).toBeNull()
    expect(billingActionForSubscription("paused")).toBeNull()
  })
})

describe("nextFacilityStatus", () => {
  it("billing only reactivates a billing_suspended facility", () => {
    expect(nextFacilityStatus("billing_suspended", "grant")).toBe("active")
    expect(nextFacilityStatus("inactive", "grant")).toBeNull()
    expect(nextFacilityStatus("pending", "grant")).toBeNull()
    expect(nextFacilityStatus("active", "grant")).toBeNull()
  })

  it("billing only suspends an active facility", () => {
    expect(nextFacilityStatus("active", "end")).toBe("billing_suspended")
    expect(nextFacilityStatus("inactive", "end")).toBeNull()
    expect(nextFacilityStatus("pending", "end")).toBeNull()
    expect(nextFacilityStatus("billing_suspended", "end")).toBeNull()
  })
})

describe("handleStripeWebhook", () => {
  it("does not change an active facility on a trialing subscription", async () => {
    await handleStripeWebhook(subEvent("customer.subscription.created", "trialing"), stripe)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it.each(["past_due", "incomplete", "paused"] as const)(
    "does not change the facility while the subscription is %s",
    async (status) => {
      await handleStripeWebhook(subEvent("customer.subscription.updated", status), stripe)
      expect(updateMock).not.toHaveBeenCalled()
      expect(listMock).not.toHaveBeenCalled()
    },
  )

  it("reactivates a billing_suspended facility when a subscription is trialing", async () => {
    facilityIs("billing_suspended")
    await handleStripeWebhook(subEvent("customer.subscription.updated", "trialing"), stripe)
    expect(updateMock).toHaveBeenCalledWith({ where: { id: "fac-1" }, data: { status: "active" } })
  })

  it.each(["inactive", "pending"])(
    "never reactivates a facility an admin set to %s",
    async (status) => {
      facilityIs(status)
      await handleStripeWebhook(subEvent("customer.subscription.updated", "trialing"), stripe)
      await handleStripeWebhook(subEvent("customer.subscription.updated", "active"), stripe)
      expect(updateMock).not.toHaveBeenCalled()
    },
  )

  it("suspends the facility for billing when the last subscription is deleted", async () => {
    await handleStripeWebhook(subEvent("customer.subscription.deleted", "canceled"), stripe)
    expect(listMock).toHaveBeenCalledWith({ customer: "cus_1", status: "all", limit: 100 })
    expect(searchMock).toHaveBeenCalledWith({
      query: 'metadata["organizationId"]:"org-1"',
      limit: 100,
    })
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: "fac-1" },
      data: { status: "billing_suspended" },
    })
  })

  it("keeps access when another subscription on the customer is active (plan swap)", async () => {
    listMock.mockResolvedValue(
      subs(
        { id: "sub_1", status: "canceled", org: "org-1" },
        { id: "sub_2", status: "active", org: "org-1" },
      ),
    )
    await handleStripeWebhook(subEvent("customer.subscription.deleted", "canceled"), stripe)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it.each(["trialing", "past_due"] as const)(
    "keeps access when another subscription for the org is %s",
    async (status) => {
      searchMock.mockResolvedValue(subs({ id: "sub_9", status, org: "org-1" }))
      await handleStripeWebhook(subEvent("customer.subscription.deleted", "canceled"), stripe)
      expect(updateMock).not.toHaveBeenCalled()
    },
  )

  it("ignores another org's live subscription on the same customer", async () => {
    listMock.mockResolvedValue(subs({ id: "sub_2", status: "active", org: "org-2" }))
    await handleStripeWebhook(subEvent("customer.subscription.deleted", "canceled"), stripe)
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: "fac-1" },
      data: { status: "billing_suspended" },
    })
  })

  it("applies the same check when an update reports the subscription is over", async () => {
    listMock.mockResolvedValue(subs({ id: "sub_2", status: "active", org: "org-1" }))
    await handleStripeWebhook(subEvent("customer.subscription.updated", "unpaid"), stripe)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("leaves the status unchanged and throws so Stripe retries when the lookup fails", async () => {
    listMock.mockRejectedValue(new Error("stripe down"))
    await expect(
      handleStripeWebhook(subEvent("customer.subscription.deleted", "canceled"), stripe),
    ).rejects.toThrow("stripe down")
    expect(updateMock).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalled()
  })

  it("ignores a late active event once the subscription has been cancelled", async () => {
    facilityIs("billing_suspended")
    retrieveMock.mockResolvedValue({ id: "sub_1", status: "canceled" })
    await handleStripeWebhook(subEvent("customer.subscription.updated", "active"), stripe)
    expect(retrieveMock).toHaveBeenCalledWith("sub_1")
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("does not touch an admin-inactive facility when its subscription is deleted", async () => {
    facilityIs("inactive")
    await handleStripeWebhook(subEvent("customer.subscription.deleted", "canceled"), stripe)
    expect(updateMock).not.toHaveBeenCalled()
    expect(listMock).not.toHaveBeenCalled()
  })
})
