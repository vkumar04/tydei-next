import { describe, expect, it, vi, beforeEach } from "vitest"
import { MB, forbidden } from "../support/import-route-harness"

const { getSession, denyUnlessPortalWriter, bulkImportVendorCogRecords } = vi.hoisted(() => ({
  getSession: vi.fn(),
  denyUnlessPortalWriter: vi.fn(),
  bulkImportVendorCogRecords: vi.fn(),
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
vi.mock("@/lib/actions/imports/vendor-cog-import", () => ({ bulkImportVendorCogRecords }))

import { POST } from "@/app/api/import-vendor-cog/route"

const URL = "http://localhost/api/import-vendor-cog"

function rawRows(count: number): Record<string, string>[] {
  return Array.from({ length: count }, (_, i) =>
    Object.fromEntries(
      Array.from({ length: 20 }, (_, c) => [`Column ${c}`, c === 3 ? `Implant description ${i} titanium sterile` : `v-${i}-${c}`]),
    ),
  )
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
  userId = `vendor-cog-user-${seq}`
  getSession.mockResolvedValue({ user: { id: userId } })
  denyUnlessPortalWriter.mockResolvedValue(null)
  bulkImportVendorCogRecords.mockResolvedValue({ imported: 2, skipped: 0 })
})

describe("POST /api/import-vendor-cog", () => {
  it("returns 401 without a session", async () => {
    getSession.mockResolvedValue(null)
    const res = await postJson({ rows: rawRows(1) })
    expect(res.status).toBe(401)
    expect(bulkImportVendorCogRecords).not.toHaveBeenCalled()
  })

  it("gates on the vendor portal writer check", async () => {
    denyUnlessPortalWriter.mockImplementation(async () => forbidden())
    const res = await postJson({ rows: rawRows(1) })
    expect(denyUnlessPortalWriter).toHaveBeenCalledWith(userId, "vendor")
    expect(res.status).toBe(403)
    expect(bulkImportVendorCogRecords).not.toHaveBeenCalled()
  })

  it("forwards rows and options to the vendor COG importer", async () => {
    const rows = rawRows(2)
    const opts = { mapping: { vendorItemNo: "Column 1", quantity: null }, vendorDivisionId: "div-1", fileName: "cog.xlsx" }
    const res = await postJson({ rows, opts })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ imported: 2, skipped: 0 })
    expect(bulkImportVendorCogRecords).toHaveBeenCalledWith(rows, opts)
  })

  it("accepts a 50,000-row raw payload well past the server-action limit", async () => {
    const rows = rawRows(50_000)
    const body = JSON.stringify({ rows })
    expect(body.length).toBeGreaterThan(10 * MB)
    const res = await postJson({ rows })
    expect(res.status).toBe(200)
    expect(bulkImportVendorCogRecords.mock.calls[0]?.[0]).toHaveLength(50_000)
    expect(bulkImportVendorCogRecords.mock.calls[0]?.[1]).toEqual({})
  })

  it("rejects a declared body over 100MB with 413", async () => {
    const res = await postJson({ rows: rawRows(1) }, { "content-length": String(100 * MB + 1) })
    expect(res.status).toBe(413)
    expect(bulkImportVendorCogRecords).not.toHaveBeenCalled()
  })

  it("returns 400 when rows are not string records", async () => {
    const res = await postJson({ rows: [{ a: 1 }] })
    expect(res.status).toBe(400)
    expect(bulkImportVendorCogRecords).not.toHaveBeenCalled()
  })

  it("returns a generic 500 without leaking the internal error", async () => {
    bulkImportVendorCogRecords.mockRejectedValue(new Error("connection refused at 10.0.0.5"))
    const res = await postJson({ rows: rawRows(1) })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: "Vendor COG import failed" })
  })
})
