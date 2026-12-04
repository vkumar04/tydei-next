import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

const expireContracts = vi.hoisted(() => vi.fn())
const runAlertSynthesisForFacility = vi.hoisted(() => vi.fn())
const facilityFindMany = vi.hoisted(() => vi.fn())
const vendorFindMany = vi.hoisted(() => vi.fn())
const runAlertSynthesisForVendor = vi.hoisted(() => vi.fn())
const callOrder = vi.hoisted((): string[] => [])
const runScheduledEmails = vi.hoisted(() => vi.fn())

vi.mock("next/server", () => ({ connection: vi.fn(async () => undefined) }))
vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }))
vi.mock("@/lib/actions/analytics/_cached", () => ({
  facilityAnalyticsTag: (id: string) => `facility-analytics:${id}`,
}))
vi.mock("@/lib/contracts/expire-contracts", () => ({ expireContracts }))
vi.mock("@/lib/alerts/synthesize-persist", () => ({ runAlertSynthesisForFacility }))
vi.mock("@/lib/alerts/vendor-synthesize-persist", () => ({ runAlertSynthesisForVendor }))
vi.mock("@/lib/emails/scheduled/run", () => ({
  runScheduledEmails,
  scheduledEmailsEnabled: () => process.env.SCHEDULED_EMAILS === "on",
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    facility: { findMany: facilityFindMany },
    vendor: { findMany: vendorFindMany },
  },
}))

import { GET } from "@/app/api/cron/synthesize-alerts/route"

const SECRET = "test-cron-secret"
const ORIGINAL_SECRET = process.env.CRON_SECRET
const ORIGINAL_SCHEDULED = process.env.SCHEDULED_EMAILS

function request(authorization?: string): Request {
  const headers = new Headers()
  if (authorization) headers.set("authorization", authorization)
  return new Request("http://localhost/api/cron/synthesize-alerts", { headers })
}

beforeEach(() => {
  vi.clearAllMocks()
  callOrder.length = 0
  process.env.CRON_SECRET = SECRET
  delete process.env.SCHEDULED_EMAILS
  runScheduledEmails.mockImplementation(async () => {
    callOrder.push("emails")
    return { enabled: true, alerts: 2, renewals: 1, digests: 0, failures: 0, rateLimited: false }
  })
  expireContracts.mockImplementation(async () => {
    callOrder.push("expire")
    return { expiring: 2, expired: 5 }
  })
  facilityFindMany.mockResolvedValue([{ id: "fac-1", name: "Facility One" }])
  vendorFindMany.mockResolvedValue([{ id: "ven-1", name: "Vendor One" }])
  runAlertSynthesisForVendor.mockImplementation(async () => {
    callOrder.push("synthesize-vendor")
    return { created: 3, updated: 0, resolved: 1 }
  })
  runAlertSynthesisForFacility.mockImplementation(async () => {
    callOrder.push("synthesize")
    return { created: 1, updated: 2, resolved: 0 }
  })
})

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET
  else process.env.CRON_SECRET = ORIGINAL_SECRET
  if (ORIGINAL_SCHEDULED === undefined) delete process.env.SCHEDULED_EMAILS
  else process.env.SCHEDULED_EMAILS = ORIGINAL_SCHEDULED
})

describe("GET /api/cron/synthesize-alerts", () => {
  it("returns 404 when CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET
    const res = await GET(request(`Bearer ${SECRET}`))
    expect(res.status).toBe(404)
    expect(expireContracts).not.toHaveBeenCalled()
  })

  it("returns 401 for a missing or wrong token and touches nothing", async () => {
    expect((await GET(request())).status).toBe(401)
    expect((await GET(request("Bearer wrong-secret"))).status).toBe(401)
    expect(expireContracts).not.toHaveBeenCalled()
    expect(facilityFindMany).not.toHaveBeenCalled()
  })

  it("expires contracts before synthesizing alerts and reports the counts", async () => {
    const res = await GET(request(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(expireContracts).toHaveBeenCalledTimes(1)
    expect(callOrder).toEqual(["expire", "synthesize", "synthesize-vendor"])
    expect(runAlertSynthesisForVendor).toHaveBeenCalledWith("ven-1", undefined)
    expect(await res.json()).toEqual({
      emails: null,
      vendors: 1,
      vendorAlerts: { created: 3, updated: 0, resolved: 1 },
      vendorFailures: [],
      facilities: 1,
      created: 1,
      updated: 2,
      resolved: 0,
      failures: [],
      lifecycle: { expiring: 2, expired: 5 },
    })
  })

  it("still synthesizes alerts when expireContracts throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const failure = new Error("db down")
    expireContracts.mockRejectedValueOnce(failure)

    const res = await GET(request(`Bearer ${SECRET}`))

    expect(res.status).toBe(200)
    expect(consoleError).toHaveBeenCalledWith("[expire-contracts]", failure)
    expect(runAlertSynthesisForFacility).toHaveBeenCalledWith("fac-1")
    expect(await res.json()).toMatchObject({ facilities: 1, created: 1, lifecycle: null })
    consoleError.mockRestore()
  })

  it("sends no scheduled email while SCHEDULED_EMAILS is unset or not \"on\"", async () => {
    await GET(request(`Bearer ${SECRET}`))
    process.env.SCHEDULED_EMAILS = "true"
    const res = await GET(request(`Bearer ${SECRET}`))
    expect(runScheduledEmails).not.toHaveBeenCalled()
    expect(await res.json()).toMatchObject({ emails: null })
  })

  it("runs scheduled emails after facility and vendor synthesis when on, with the route's start time", async () => {
    process.env.SCHEDULED_EMAILS = "on"
    let synthesizedAt = 0
    runAlertSynthesisForFacility.mockImplementationOnce(async () => {
      callOrder.push("synthesize")
      await new Promise((resolve) => setTimeout(resolve, 5))
      synthesizedAt = Date.now()
      return { created: 1, updated: 2, resolved: 0 }
    })
    const res = await GET(request(`Bearer ${SECRET}`))
    expect(callOrder).toEqual(["expire", "synthesize", "synthesize-vendor", "emails"])
    const [{ now, startedAt }] = runScheduledEmails.mock.calls[0] as [{ now: Date; startedAt: number }]
    expect(now).toBeInstanceOf(Date)
    expect(typeof startedAt).toBe("number")
    expect(startedAt).toBeLessThanOrEqual(now.getTime())
    expect(startedAt).toBeLessThan(synthesizedAt)
    expect(await res.json()).toMatchObject({
      emails: { alerts: 2, renewals: 1, digests: 0, failures: 0 },
    })
  })

  it("still answers when the email run throws", async () => {
    process.env.SCHEDULED_EMAILS = "on"
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    runScheduledEmails.mockRejectedValueOnce(new Error("resend down"))
    const res = await GET(request(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ emails: null, created: 1 })
    consoleError.mockRestore()
  })
})
