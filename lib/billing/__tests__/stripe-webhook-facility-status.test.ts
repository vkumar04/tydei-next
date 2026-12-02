import { beforeEach, describe, expect, it, vi } from "vitest"
import type Stripe from "stripe"

const { findFirstMock, updateMock } = vi.hoisted(() => ({
  findFirstMock: vi.fn(),
  updateMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { facility: { findFirst: findFirstMock, update: updateMock } },
}))

import { facilityStatusForSubscription, handleStripeWebhook } from "@/lib/billing/stripe-webhook"

function subEvent(type: string, status: Stripe.Subscription.Status): Stripe.Event {
  return {
    type,
    data: { object: { id: "sub_1", status, metadata: { organizationId: "org-1" } } },
  } as unknown as Stripe.Event
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "info").mockImplementation(() => {})
  findFirstMock.mockResolvedValue({ id: "fac-1", status: "active" })
})

describe("facilityStatusForSubscription", () => {
  it("keeps trialing and active subscriptions in access", () => {
    expect(facilityStatusForSubscription("active")).toBe("active")
    expect(facilityStatusForSubscription("trialing")).toBe("active")
  })

  it("ends access only for subscriptions that are over", () => {
    expect(facilityStatusForSubscription("canceled")).toBe("inactive")
    expect(facilityStatusForSubscription("unpaid")).toBe("inactive")
    expect(facilityStatusForSubscription("incomplete_expired")).toBe("inactive")
  })

  it("leaves the facility alone during a payment grace period", () => {
    expect(facilityStatusForSubscription("past_due")).toBeNull()
    expect(facilityStatusForSubscription("incomplete")).toBeNull()
    expect(facilityStatusForSubscription("paused")).toBeNull()
  })
})

describe("handleStripeWebhook", () => {
  it("does not lock out a trialing facility", async () => {
    await handleStripeWebhook(subEvent("customer.subscription.created", "trialing"))
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("does not lock out a facility whose card is past due", async () => {
    await handleStripeWebhook(subEvent("customer.subscription.updated", "past_due"))
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("marks the facility inactive when the subscription is deleted", async () => {
    await handleStripeWebhook(subEvent("customer.subscription.deleted", "canceled"))
    expect(updateMock).toHaveBeenCalledWith({ where: { id: "fac-1" }, data: { status: "inactive" } })
  })

  it("reactivates an inactive facility when its subscription becomes active", async () => {
    findFirstMock.mockResolvedValue({ id: "fac-1", status: "inactive" })
    await handleStripeWebhook(subEvent("customer.subscription.updated", "active"))
    expect(updateMock).toHaveBeenCalledWith({ where: { id: "fac-1" }, data: { status: "active" } })
  })
})
