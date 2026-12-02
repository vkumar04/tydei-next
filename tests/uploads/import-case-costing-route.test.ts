import { describe, expect, it, vi, beforeEach } from "vitest"
import { MB, fileFor, forbidden, postForm } from "../support/import-route-harness"

const { getSession, denyUnlessPortalWriter, ingestCaseDataCSV, ingestCaseProceduresCSV, ingestCaseSuppliesCSV } = vi.hoisted(() => ({
  getSession: vi.fn(),
  denyUnlessPortalWriter: vi.fn(),
  ingestCaseDataCSV: vi.fn(),
  ingestCaseProceduresCSV: vi.fn(),
  ingestCaseSuppliesCSV: vi.fn(),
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
vi.mock("@/lib/actions/imports/case-costing-import", () => ({
  ingestCaseDataCSV,
  ingestCaseProceduresCSV,
  ingestCaseSuppliesCSV,
}))

import { POST } from "@/app/api/import-case-costing/route"

const URL = "http://localhost/api/import-case-costing"
const CSV = "Case ID,Surgery Date\nC-1,2026-01-05\n"

let seq = 0
let userId = ""
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  seq += 1
  userId = `case-user-${seq}`
  getSession.mockResolvedValue({ user: { id: userId } })
  denyUnlessPortalWriter.mockResolvedValue(null)
  ingestCaseDataCSV.mockResolvedValue({ created: 1, updated: 0, failed: 0, errors: [] })
  ingestCaseProceduresCSV.mockResolvedValue({ created: 2, failed: 0, errors: [] })
  ingestCaseSuppliesCSV.mockResolvedValue({ created: 3, failed: 1, errors: ["row 4: bad cost"] })
})

describe("POST /api/import-case-costing", () => {
  it("returns 401 without a session", async () => {
    getSession.mockResolvedValue(null)
    const { status } = await postForm(POST, URL, { kind: "case_data", file: fileFor("c.csv", CSV, "text/csv") })
    expect(status).toBe(401)
    expect(ingestCaseDataCSV).not.toHaveBeenCalled()
  })

  it("gates on the facility portal writer check", async () => {
    denyUnlessPortalWriter.mockImplementation(async () => forbidden("Your access is read-only"))
    const { status, body } = await postForm(POST, URL, { kind: "case_data", file: fileFor("c.csv", CSV, "text/csv") })
    expect(denyUnlessPortalWriter).toHaveBeenCalledWith(userId, "facility")
    expect(status).toBe(403)
    expect(body).toEqual({ error: "Your access is read-only" })
  })

  it.each([
    ["case_data", ingestCaseDataCSV, { created: 1, updated: 0, failed: 0, errors: [] }],
    ["case_procedures", ingestCaseProceduresCSV, { created: 2, failed: 0, errors: [] }],
    ["case_supplies", ingestCaseSuppliesCSV, { created: 3, failed: 1, errors: ["row 4: bad cost"] }],
  ] as const)("routes %s files to their ingester with the CSV text and file name", async (kind, ingester, expected) => {
    const { status, body } = await postForm(POST, URL, { kind, file: fileFor(`${kind}.csv`, CSV, "text/csv") })
    expect(status).toBe(200)
    expect(body).toEqual(expected)
    expect(ingester).toHaveBeenCalledWith(CSV, `${kind}.csv`)
  })

  it("rejects an unknown kind", async () => {
    const { status, body } = await postForm(POST, URL, { kind: "invoices", file: fileFor("c.csv", CSV, "text/csv") })
    expect(status).toBe(400)
    expect(body).toEqual({ error: "Unknown case-costing file kind" })
  })

  it("rejects a form without a file", async () => {
    const { status, body } = await postForm(POST, URL, { kind: "case_data" })
    expect(status).toBe(400)
    expect(body).toEqual({ error: "No file provided" })
  })

  it("rejects a declared body over the 50MB cap with 413 before parsing", async () => {
    const res = await POST(
      new Request(URL, {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=----x", "content-length": String(52 * MB) },
        body: "------x--",
      }),
    )
    expect(res.status).toBe(413)
    expect(ingestCaseDataCSV).not.toHaveBeenCalled()
  })

  it("carries a supplies export bigger than the server-action limit", async () => {
    const line = "C-000001,SKU-12345-A,Cortical screw 3.5mm titanium sterile,2,1234.56\n"
    const big = "Case ID,Item,Description,Qty,Cost\n" + line.repeat(Math.ceil((12 * MB) / line.length))
    const { status } = await postForm(POST, URL, { kind: "case_supplies", file: fileFor("supplies.csv", big, "text/csv") })
    expect(status).toBe(200)
    const text = ingestCaseSuppliesCSV.mock.calls[0]?.[0] as string
    expect(text.length).toBeGreaterThan(10 * MB)
  })
})
