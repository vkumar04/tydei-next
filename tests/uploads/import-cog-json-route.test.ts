import { describe, expect, it, vi, beforeEach } from "vitest"
import { cogFixtureRows } from "../support/upload-fixtures"
import { MB, forbidden } from "../support/import-route-harness"

const { getSession, denyUnlessPortalWriter, bulkImportCOGRecords, ingestCOGRecordsRows } = vi.hoisted(() => ({
  getSession: vi.fn(),
  denyUnlessPortalWriter: vi.fn(),
  bulkImportCOGRecords: vi.fn(),
  ingestCOGRecordsRows: vi.fn(),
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
vi.mock("@/lib/actions/cog-import", () => ({ bulkImportCOGRecords }))
vi.mock("@/lib/actions/imports/cog-csv-import", () => ({ ingestCOGRecordsRows }))

import { POST } from "@/app/api/import-cog/route"

const URL = "http://localhost/api/import-cog"
const RESULT = {
  imported: 46_512,
  overwritten: 0,
  skipped: 0,
  errors: 0,
  matched: 40_000,
  unmatched: 6_512,
  onContractRate: 0.8,
  recomputeFailures: [],
}

function mappedRecords(count: number) {
  return cogFixtureRows(count, 7).map((r) => ({
    inventoryNumber: `INV-${r.po}`,
    inventoryDescription: `${r.description} STERILE SINGLE-USE TITANIUM ALLOY PK/1`,
    vendorName: r.vendor,
    vendorItemNo: r.vendorItemNo,
    manufacturerNo: `MFR-${r.vendorItemNo}`,
    poNumber: r.po,
    unitCost: r.unitCost,
    extendedPrice: Math.round(r.unitCost * r.quantity * 100) / 100,
    quantity: r.quantity,
    transactionDate: r.date.toISOString().slice(0, 10),
    category: r.category,
  }))
}

function postJson(payload: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
  )
}

let userId = ""
let seq = 0
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  seq += 1
  userId = `cog-json-user-${seq}`
  getSession.mockResolvedValue({ user: { id: userId } })
  denyUnlessPortalWriter.mockResolvedValue(null)
  bulkImportCOGRecords.mockResolvedValue(RESULT)
})

describe("POST /api/import-cog with mapped JSON records", () => {
  it("returns 401 without a session and never reads the payload", async () => {
    getSession.mockResolvedValue(null)
    const res = await postJson({ facilityId: "f", records: mappedRecords(1), duplicateStrategy: "skip" })
    expect(res.status).toBe(401)
    expect(denyUnlessPortalWriter).not.toHaveBeenCalled()
    expect(bulkImportCOGRecords).not.toHaveBeenCalled()
  })

  it("returns the facility write gate's 403 before importing", async () => {
    denyUnlessPortalWriter.mockImplementation(async () => forbidden("Your access is read-only"))
    const res = await postJson({ facilityId: "f", records: mappedRecords(1), duplicateStrategy: "skip" })
    expect(denyUnlessPortalWriter).toHaveBeenCalledWith(userId, "facility")
    expect(res.status).toBe(403)
    expect(bulkImportCOGRecords).not.toHaveBeenCalled()
  })

  it("imports a 46,512-row payload larger than the 10MB server-action limit in one request", async () => {
    const records = mappedRecords(46_512)
    const payload = { facilityId: "fac-1", records, duplicateStrategy: "overwrite" as const }
    const bytes = new TextEncoder().encode(JSON.stringify(payload)).byteLength
    expect(bytes).toBeGreaterThan(10 * MB)
    const res = await postJson(payload, { "content-length": String(bytes) })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(RESULT)
    expect(bulkImportCOGRecords).toHaveBeenCalledTimes(1)
    const input = bulkImportCOGRecords.mock.calls[0]?.[0] as { records: unknown[]; duplicateStrategy: string }
    expect(input.records).toHaveLength(46_512)
    expect(input.duplicateStrategy).toBe("overwrite")
  })

  it("rejects a declared body over 100MB with 413 before parsing", async () => {
    const res = await postJson({ facilityId: "f", records: mappedRecords(1), duplicateStrategy: "skip" }, {
      "content-length": String(100 * MB + 1),
    })
    expect(res.status).toBe(413)
    expect(((await res.json()) as { error: string }).error).toMatch(/100MB limit/)
    expect(bulkImportCOGRecords).not.toHaveBeenCalled()
  })

  it("returns 400 for a payload that fails the import schema", async () => {
    const res = await postJson({ facilityId: "f", records: [], duplicateStrategy: "skip" })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe("Invalid COG import payload")
    expect(bulkImportCOGRecords).not.toHaveBeenCalled()
  })

  it("returns 400 for a body that is not JSON", async () => {
    const res = await postJson("{oops")
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe("Request body is not valid JSON")
  })

  it("shares the per-user rate limit with the file upload path", async () => {
    let last = 0
    for (let i = 0; i < 11; i++) {
      const res = await postJson({ facilityId: "f", records: mappedRecords(1), duplicateStrategy: "skip" })
      last = res.status
    }
    expect(last).toBe(429)
    expect(bulkImportCOGRecords).toHaveBeenCalledTimes(10)
  })
})
