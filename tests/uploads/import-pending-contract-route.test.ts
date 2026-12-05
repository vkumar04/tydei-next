import { describe, expect, it, vi, beforeEach } from "vitest"
import { MB, forbidden } from "../support/import-route-harness"

const { getSession, denyUnlessPortalWriter, createPendingContract, savePendingContractDraft } =
  vi.hoisted(() => ({
    getSession: vi.fn(),
    denyUnlessPortalWriter: vi.fn(),
    createPendingContract: vi.fn(),
    savePendingContractDraft: vi.fn(),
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
vi.mock("@/lib/actions/pending-contracts", () => ({
  createPendingContract,
  savePendingContractDraft,
}))

import { POST } from "@/app/api/import-pending-contract/route"

const URL = "http://localhost/api/import-pending-contract"

function contract(skuCount: number) {
  return {
    vendorId: "ven-1",
    vendorName: "Vendor One",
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

function submission(skuCount: number, facilityIds: string[] = ["fac-1"]) {
  return {
    submission: contract(skuCount),
    targets: facilityIds.map((facilityId) => ({ facilityId, facilityName: `Facility ${facilityId}` })),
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
  savePendingContractDraft.mockResolvedValue({ ok: true, data: { id: "draft-1", status: "draft" } })
})

describe("POST /api/import-pending-contract draft mode", () => {
  it("saves a draft with light validation and never submits", async () => {
    const res = await postJson({ draft: true, submission: { contractName: "Half-finished" } })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ draft: { id: "draft-1", status: "draft" } })
    expect(savePendingContractDraft).toHaveBeenCalledWith(
      expect.objectContaining({ contractName: "Half-finished" }),
    )
    expect(createPendingContract).not.toHaveBeenCalled()
  })

  it("rejects a draft without a name and returns the action's refusal as 400", async () => {
    const noName = await postJson({ draft: true, submission: { contractName: " " } })
    expect(noName.status).toBe(400)
    expect(savePendingContractDraft).not.toHaveBeenCalled()

    savePendingContractDraft.mockResolvedValue({ ok: false, error: "Choose one of your own divisions" })
    const refused = await postJson({ draft: true, submission: { contractName: "x" } })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ error: "Choose one of your own divisions" })
  })

  it("still refuses read-only callers before saving a draft", async () => {
    denyUnlessPortalWriter.mockResolvedValue(forbidden())
    const res = await postJson({ draft: true, submission: { contractName: "x" } })
    expect(res.status).toBe(403)
    expect(savePendingContractDraft).not.toHaveBeenCalled()
  })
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

  it("names the first invalid field in the 400 body", async () => {
    const payload = submission(1)
    const res = await postJson({ ...payload, submission: { ...payload.submission, contractName: "" } })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toMatch(/^Invalid contract submission: Contract name /)
    expect(body.error).not.toContain("submission.")
  })

  it("accepts an 80,000-SKU submission well past the server-action limit", async () => {
    const payload = submission(80_000)
    expect(JSON.stringify(payload).length).toBeGreaterThan(10 * MB)
    const res = await postJson(payload)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ results: [{ status: "fulfilled", value: { id: "pc-1" } }] })
    expect(createPendingContract).toHaveBeenCalledTimes(1)
  })

  it("parses the catalog once and fans out to every facility in order, one at a time", async () => {
    const order: string[] = []
    let inFlight = 0
    let maxInFlight = 0
    createPendingContract.mockImplementation(async (input: { facilityId?: string }) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 1))
      order.push(input.facilityId ?? "none")
      inFlight -= 1
      return { id: `pc-${input.facilityId}` }
    })
    const res = await postJson(submission(10, ["fac-a", "fac-b", "fac-c"]))
    const body = (await res.json()) as { results: { status: string }[] }
    expect(order).toEqual(["fac-a", "fac-b", "fac-c"])
    expect(maxInFlight).toBe(1)
    expect(body.results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"])
  })

  it("reports a plain validation message per failed facility but hides internal errors", async () => {
    class InternalDbError extends Error {}
    createPendingContract
      .mockResolvedValueOnce({ id: "pc-ok" })
      .mockRejectedValueOnce(new Error("Each term must have at least one tier"))
      .mockRejectedValueOnce(new InternalDbError("connection terminated at 10.0.0.3"))
    const res = await postJson(submission(1, ["fac-a", "fac-b", "fac-c"]))
    const body = (await res.json()) as { results: { status: string; reason?: string }[] }
    expect(body.results).toEqual([
      { status: "fulfilled", value: { id: "pc-ok" } },
      { status: "rejected", reason: "Each term must have at least one tier" },
      { status: "rejected", reason: "Contract submission failed" },
    ])
  })

  it("passes a UserFacingError message through", async () => {
    const { TieInLinkError, TIE_IN_REFERENCE_NOT_FOUND_MESSAGE } = await import(
      "@/lib/contracts/tie-in-capital-link"
    )
    createPendingContract.mockRejectedValueOnce(
      new TieInLinkError(TIE_IN_REFERENCE_NOT_FOUND_MESSAGE),
    )
    const res = await postJson(submission(1, ["fac-a"]))
    const body = (await res.json()) as { results: { status: string; reason?: string }[] }
    expect(body.results).toEqual([
      { status: "rejected", reason: TIE_IN_REFERENCE_NOT_FOUND_MESSAGE },
    ])
  })

  it("answers a repeated facility with a duplicate result in its own slot", async () => {
    const res = await postJson(submission(1, ["fac-a", "fac-a", "fac-b"]))
    const body = (await res.json()) as { results: { status: string; reason?: string }[] }
    expect(body.results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"])
    expect(body.results[1]?.reason).toBe("Duplicate facility in this submission")
    expect(createPendingContract).toHaveBeenCalledTimes(2)
  })

  it("treats facility-less targets with different names as distinct", async () => {
    const res = await postJson({
      submission: contract(1),
      targets: [{ facilityName: "North Clinic" }, { facilityName: "South Clinic" }, { facilityName: "north clinic " }],
    })
    const body = (await res.json()) as { results: { status: string }[] }
    expect(body.results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "rejected"])
    expect(createPendingContract).toHaveBeenCalledTimes(2)
  })

  it("rejects more than the shared facility cap before creating anything", async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `fac-${i}`)
    const res = await postJson(submission(1, ids))
    expect(res.status).toBe(400)
    expect(createPendingContract).not.toHaveBeenCalled()
  })
})
