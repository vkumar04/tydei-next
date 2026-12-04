import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import { setupTestDb, teardownTestDb } from "@/tests/setup/postgres-testcontainer"

const session = vi.hoisted(() => ({ facilityId: "" }))
const sent = vi.hoisted(() => ({ emails: [] as string[], inApp: [] as string[] }))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: session.facilityId }, user: { id: "fac-user" } })),
  requireAuth: vi.fn(),
}))
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async (input: { to: string }) => {
    sent.emails.push(input.to)
    return { id: "mock" }
  }),
}))
vi.mock("@/lib/notifications/in-app-helper", () => ({
  createInAppNotificationsInternal: vi.fn(async (input: { userIds: string[] }) => {
    sent.inApp.push(...input.userIds)
  }),
}))

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let notifyVendorOfPendingDecision: typeof import("@/lib/actions/notifications").notifyVendorOfPendingDecision

const users: Record<string, string> = {}
const pending: Record<string, string> = {}

d("submission decision recipients (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    process.env.DATABASE_URL = ctx.databaseUrl
    process.env.RESEND_API_KEY = "re_dummy_for_tests"
    ;({ prisma } = await import("@/lib/db"))
    ;({ notifyVendorOfPendingDecision } = await import("@/lib/actions/notifications"))

    const org = await prisma.organization.create({ data: { name: "Vendor Org", slug: `vorg-${Date.now()}` } })
    const vendor = await prisma.vendor.create({ data: { name: "Decision Vendor", organizationId: org.id } })
    const facility = await prisma.facility.create({ data: { name: "Decision Facility" } })
    session.facilityId = facility.id
    const divA = await prisma.vendorDivision.create({ data: { vendorId: vendor.id, name: "A", code: "A" } })
    const divB = await prisma.vendorDivision.create({ data: { vendorId: vendor.id, name: "B", code: "B" } })

    async function member(
      key: string,
      tier: "super" | "advanced" | "user",
      divisions: string[],
      opts: { verified?: boolean; deactivated?: boolean } = {},
    ) {
      const u = await prisma.user.create({
        data: {
          name: key,
          email: `${key}@example.com`,
          emailVerified: opts.verified ?? true,
          deactivatedAt: opts.deactivated ? new Date("2026-01-01") : null,
        },
      })
      await prisma.member.create({ data: { organizationId: org.id, userId: u.id, accessTier: tier } })
      for (const divisionId of divisions) {
        await prisma.divisionMember.create({ data: { divisionId, userId: u.id } })
      }
      users[key] = u.id
    }
    await member("dec-a", "advanced", [divA.id])
    await member("dec-b", "advanced", [divB.id])
    await member("dec-super", "super", [])
    await member("dec-none", "user", [])
    await member("dec-a-gone", "advanced", [divA.id], { deactivated: true })
    await member("dec-a-unverified", "advanced", [divA.id], { verified: false })

    for (const [key, divisionId] of [
      ["a", divA.id],
      ["none", null],
    ] as const) {
      const p = await prisma.pendingContract.create({
        data: {
          vendorId: vendor.id,
          vendorName: vendor.name,
          facilityId: facility.id,
          contractName: `Decision ${key}`,
          contractType: "usage",
          status: "submitted",
          vendorDivisionId: divisionId,
        },
      })
      pending[key] = p.id
    }
  }, 240_000)

  afterAll(async () => {
    if (ctx) await teardownTestDb(ctx)
  })

  function reset() {
    sent.emails.length = 0
    sent.inApp.length = 0
  }

  it("a division-A rejection reaches A and unrestricted members only, never deactivated or unverified ones", async () => {
    reset()
    await notifyVendorOfPendingDecision({
      contractName: "Decision a",
      vendorName: "Decision Vendor",
      pendingId: pending.a,
      decision: "rejected",
      reviewNotes: "Line 4 is above tier",
    })
    expect(sent.emails.sort()).toEqual(["dec-a@example.com", "dec-super@example.com"])
    expect(sent.inApp.sort()).toEqual([users["dec-a"], users["dec-super"]].sort())
  })

  it("a null-division decision reaches every eligible member, including zero-division members", async () => {
    reset()
    await notifyVendorOfPendingDecision({
      contractName: "Decision none",
      vendorName: "Decision Vendor",
      pendingId: pending.none,
      decision: "approved",
    })
    expect(sent.emails.sort()).toEqual([
      "dec-a@example.com",
      "dec-b@example.com",
      "dec-none@example.com",
      "dec-super@example.com",
    ])
  })
})
