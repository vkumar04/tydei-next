import { describe, expect, it, vi, beforeEach } from "vitest"
import { MB, forbidden } from "../support/import-route-harness"

const { getSession, denyUnlessPortalWriter, createPendingContract } = vi.hoisted(() => ({
  getSession: vi.fn(),
  denyUnlessPortalWriter: vi.fn(),
  createPendingContract: vi.fn(),
}))

vi.mock("@/lib/auth-server", () => ({
  auth: { api: { getSession: (args: unknown) => getSession(args) } },
}))
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock("@/lib/api/import-route-auth", () => ({ denyUnlessPortalWriter }))
vi.mock("@/lib/actions/pending-contracts", () => ({ createPendingContract }))

import { POST } from "@/app/api/import-pending-contract/route"

const URL = "http://localhost/api/import-pending-contract"

function submission(skuCount: number) {
  return {
    vendorId: "ven-1",
    vendorName: "Vendor One",
    facilityId: "fac-1",
    contractName: "Large catalog agreement",
    contractType: "usage",
    pricingData: {
      items: Array.from({ length: skuCount }, (_, i) => ({
        vendorItemNo: `SKU-${i}`,
        description: `Implant component ${i} titanium sterile packaged`,
        unitPrice: 100 + i,
        uom: "EA",
        category: "Ortho-Joints",
      })),
    },
  }
}

function postJson(payload: unknown) {
  return POST(
    new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  )
}

let seq = 0
let userId = ""
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  seq += 1
  userId = `pending-user-${seq}`
  getSession.mockResolvedValue({ user: { id: userId } })
  denyUnlessPortalWriter.mockResolvedValue(null)
  createPendingContract.mockResolvedValue({ id: "pc-1" })
})

describe("POST /api/import-pending-contract", () => {
  it("returns 401 without a session and never reads the action", async () => {
    getSession.mockResolvedValue(null)
    const res = await postJson(submission(1))
    expect(res.status).toBe(401)
    expect(createPendingContract).not.toHaveBeenCalled()
  })

  it("gates on the vendor portal writer check", async () => {
    denyUnlessPortalWriter.mockImplementation(async () => forbidden())
    const res = await postJson(submission(1))
    expect(denyUnlessPortalWriter).toHaveBeenCalledWith(userId, "vendor")
    expect(res.status).toBe(403)
    expect(createPendingContract).not.toHaveBeenCalled()
  })

  it("rejects a payload that fails the submission schema", async () => {
    const res = await postJson({ contractName: "" })
    expect(res.status).toBe(400)
    expect(createPendingContract).not.toHaveBeenCalled()
  })

  it("accepts an 80,000-SKU submission well past the server-action limit", async () => {
    const payload = submission(80_000)
    expect(JSON.stringify(payload).length).toBeGreaterThan(10 * MB)
    const res = await postJson(payload)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: "pc-1" })
    expect(createPendingContract).toHaveBeenCalledTimes(1)
  })
})
