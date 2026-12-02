import { describe, expect, it, vi, beforeEach } from "vitest"
import { MB, forbidden } from "../support/import-route-harness"

const { getSession, denyUnlessPortalWriter, importContractPricingSafe } = vi.hoisted(() => ({
  getSession: vi.fn(),
  denyUnlessPortalWriter: vi.fn(),
  importContractPricingSafe: vi.fn(),
}))

vi.mock("@/lib/auth-server", () => ({
  auth: { api: { getSession: (args: unknown) => getSession(args) } },
}))
vi.mock("@/lib/auth/active-session", async () => {
  const { auth } = await import("@/lib/auth-server")
  return {
    getActiveSession: (headers: Headers) => auth.api.getSession({ headers }),
  }
})
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock("@/lib/api/import-route-auth", () => ({ denyUnlessPortalWriter }))
vi.mock("@/lib/actions/pricing-files", () => ({ importContractPricingSafe }))

import { POST } from "@/app/api/import-contract-pricing/route"

const URL = "http://localhost/api/import-contract-pricing"

function items(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    vendorItemNo: `SKU-${i}`,
    description: `Implant component ${i} titanium sterile packaged long description`,
    category: "Ortho-Joints",
    unitPrice: 100 + i,
    uom: "EA",
  }))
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
  userId = `contract-pricing-user-${seq}`
  getSession.mockResolvedValue({ user: { id: userId } })
  denyUnlessPortalWriter.mockResolvedValue(null)
  importContractPricingSafe.mockResolvedValue({ ok: true, data: { imported: 2 } })
})

describe("POST /api/import-contract-pricing", () => {
  it("returns 401 without a session", async () => {
    getSession.mockResolvedValue(null)
    const res = await postJson({ contractId: "c-1", items: items(1) })
    expect(res.status).toBe(401)
    expect(importContractPricingSafe).not.toHaveBeenCalled()
  })

  it("gates on the facility portal writer check", async () => {
    denyUnlessPortalWriter.mockImplementation(async () => forbidden())
    const res = await postJson({ contractId: "c-1", items: items(1) })
    expect(denyUnlessPortalWriter).toHaveBeenCalledWith(userId, "facility")
    expect(res.status).toBe(403)
    expect(importContractPricingSafe).not.toHaveBeenCalled()
  })

  it("replaces the whole catalog in one import call, even past the server-action limit", async () => {
    const payload = { contractId: "c-1", items: items(80_000), categoryRemap: { joints: "Ortho-Joints" } }
    expect(JSON.stringify(payload).length).toBeGreaterThan(10 * MB)
    const res = await postJson(payload)
    expect(res.status).toBe(200)
    expect(importContractPricingSafe).toHaveBeenCalledTimes(1)
    expect(importContractPricingSafe).toHaveBeenCalledWith({ ...payload, mode: "replace" })
  })

  it("keeps a blank price cell instead of rejecting the whole catalog", async () => {
    const res = await postJson({
      contractId: "c-1",
      items: [{ vendorItemNo: "SKU-1", unitPrice: null, listPrice: null }, { vendorItemNo: "SKU-2", unitPrice: 12 }],
    })
    expect(res.status).toBe(200)
    const call = importContractPricingSafe.mock.calls[0]?.[0] as { items: { unitPrice: number; listPrice?: number }[] }
    expect(Number.isNaN(call.items[0]?.unitPrice)).toBe(true)
    expect(call.items[0]?.listPrice).toBeUndefined()
    expect(call.items[1]?.unitPrice).toBe(12)
  })
})
