import { describe, expect, it, vi, beforeEach } from "vitest"
import { MB, forbidden } from "../support/import-route-harness"

const { getSession, denyUnlessPortalWriter, bulkImportPricingFiles } = vi.hoisted(() => ({
  getSession: vi.fn(),
  denyUnlessPortalWriter: vi.fn(),
  bulkImportPricingFiles: vi.fn(),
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
vi.mock("@/lib/actions/pricing-files", () => ({ bulkImportPricingFiles }))

import { POST } from "@/app/api/import-pricing-files/route"

const URL = "http://localhost/api/import-pricing-files"

function records(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    vendorItemNo: `SKU-${200000 + i}-A`,
    manufacturerNo: `MFR-${300000 + i}`,
    productDescription: `Cortical screw 3.5mm x ${20 + (i % 40)}mm titanium sterile`,
    listPrice: 2000,
    contractPrice: 1234.56,
    effectiveDate: "2026-01-01",
    expirationDate: "2028-12-31",
    category: "Orthopedics - Trauma",
    uom: "EA",
  }))
}

function postJson(payload: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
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
  userId = `pricing-files-user-${seq}`
  getSession.mockResolvedValue({ user: { id: userId } })
  denyUnlessPortalWriter.mockResolvedValue(null)
  bulkImportPricingFiles.mockResolvedValue({ imported: 1, errors: 0 })
})

describe("POST /api/import-pricing-files", () => {
  it("returns 401 without a session", async () => {
    getSession.mockResolvedValue(null)
    const res = await postJson({ vendorId: "v", facilityId: "f", records: records(1) })
    expect(res.status).toBe(401)
    expect(bulkImportPricingFiles).not.toHaveBeenCalled()
  })

  it("gates on the facility portal writer check", async () => {
    denyUnlessPortalWriter.mockImplementation(async () => forbidden("Your access is read-only"))
    const res = await postJson({ vendorId: "v", facilityId: "f", records: records(1) })
    expect(denyUnlessPortalWriter).toHaveBeenCalledWith(userId, "facility")
    expect(res.status).toBe(403)
    expect(bulkImportPricingFiles).not.toHaveBeenCalled()
  })

  it("imports a 100,000-row catalog in one request with the category remap", async () => {
    const payload = { vendorId: "v", facilityId: "f", records: records(100_000), categoryRemap: { Trauma: "Orthopedics - Trauma" } }
    expect(JSON.stringify(payload).length).toBeGreaterThan(10 * MB)
    bulkImportPricingFiles.mockResolvedValue({ imported: 100_000, errors: 0 })
    const res = await postJson(payload)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imported: 100_000, errors: 0 })
    const input = bulkImportPricingFiles.mock.calls[0]?.[0] as { records: unknown[]; categoryRemap: Record<string, string> }
    expect(input.records).toHaveLength(100_000)
    expect(input.categoryRemap).toEqual({ Trauma: "Orthopedics - Trauma" })
  })

  it("rejects a declared body over 100MB with 413", async () => {
    const res = await postJson({ vendorId: "v", facilityId: "f", records: records(1) }, { "content-length": String(100 * MB + 1) })
    expect(res.status).toBe(413)
    expect(bulkImportPricingFiles).not.toHaveBeenCalled()
  })

  it("returns 400 when the payload fails the pricing schema", async () => {
    const res = await postJson({ vendorId: "v", facilityId: "f", records: [] })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Invalid pricing import payload" })
  })
})
