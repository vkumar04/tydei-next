import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  alertFindFirst: vi.fn(),
  poFindFirst: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    alert: { findFirst: mocks.alertFindFirst },
    purchaseOrder: { findFirst: mocks.poFindFirst },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

import { getAlert } from "@/lib/actions/alerts"
import { getPurchaseOrder } from "@/lib/actions/purchase-orders"

beforeEach(() => vi.clearAllMocks())

describe("detail reads answer null for an id the caller cannot see", () => {
  it("getAlert scopes to the caller's facility and returns null on a miss", async () => {
    mocks.alertFindFirst.mockResolvedValue(null)
    await expect(getAlert("other-facility-alert")).resolves.toBeNull()
    expect(mocks.alertFindFirst.mock.calls[0]![0].where).toEqual({
      id: "other-facility-alert",
      facilityId: "fac-1",
    })
  })

  it("getPurchaseOrder scopes to the caller's facility and returns null on a miss", async () => {
    mocks.poFindFirst.mockResolvedValue(null)
    await expect(getPurchaseOrder("missing-po")).resolves.toBeNull()
    expect(mocks.poFindFirst.mock.calls[0]![0].where).toEqual({
      id: "missing-po",
      facilityId: "fac-1",
    })
  })
})
