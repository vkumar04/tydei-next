import { describe, expect, it, vi, beforeEach } from "vitest"

const { getSession, denyUnlessPortalWriter, importCases } = vi.hoisted(() => ({
  getSession: vi.fn(),
  denyUnlessPortalWriter: vi.fn(),
  importCases: vi.fn(),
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
vi.mock("@/lib/actions/cases", () => ({ importCases }))

import { POST } from "@/app/api/import-cases/route"

function postJson(payload: unknown) {
  return POST(
    new Request("http://localhost/api/import-cases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  )
}

let seq = 0
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  seq += 1
  getSession.mockResolvedValue({ user: { id: `cases-user-${seq}` } })
  denyUnlessPortalWriter.mockResolvedValue(null)
  importCases.mockResolvedValue({ imported: 1, errors: 0, caseIds: { "C-1": "case-1" } })
})

describe("POST /api/import-cases", () => {
  it("accepts a case whose supply credits net to negative spend", async () => {
    const res = await postJson({
      facilityId: "fac-1",
      cases: [{ caseNumber: "C-1", dateOfSurgery: "2026-11-01", totalSpend: -120.5 }],
    })
    expect(res.status).toBe(200)
    expect(importCases).toHaveBeenCalledTimes(1)
  })

  it("names the offending field when a case is malformed", async () => {
    const res = await postJson({ cases: [{ caseNumber: "", dateOfSurgery: "2026-11-01", totalSpend: 10 }] })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toContain("cases.0.caseNumber")
    expect(importCases).not.toHaveBeenCalled()
  })
})
