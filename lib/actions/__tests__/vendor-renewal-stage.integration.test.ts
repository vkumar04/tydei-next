import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import { setupTestDb, teardownTestDb } from "@/tests/setup/postgres-testcontainer"
import { effectiveVendorRenewalStage } from "@/lib/renewals/vendor-stages"

const caller = vi.hoisted(() => ({
  vendorId: "",
  userId: "",
  authUserId: "",
  divisionIds: undefined as string[] | undefined,
  readOnly: false,
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: caller.vendorId },
    user: { id: caller.userId },
    divisionIds: caller.divisionIds,
  })),
  callerVendorDivisionIds: vi.fn(async () => caller.divisionIds),
}))
vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: caller.authUserId } })),
  requireFacility: vi.fn(),
}))
vi.mock("@/lib/actions/auth-permissions", async () => {
  const { AccessDeniedError } = await import("@/lib/auth/access-denied")
  return {
    requireCanMutate: vi.fn(async () => {
      if (caller.readOnly) throw new AccessDeniedError("Your access is read-only")
      return { tier: "advanced", side: "vendor" }
    }),
  }
})

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let action: typeof import("@/lib/actions/vendor-renewal-stage")
let renewals: typeof import("@/lib/actions/renewals")

const ids = {
  vendor: "",
  otherVendor: "",
  facility: "",
  vendorUser: "",
  facilityUser: "",
  otherVendorUser: "",
  a: "",
  c: "",
  inA: "",
  undivisioned: "",
  inC: "",
  grouped: "",
  expired: "",
  draft: "",
  pending: "",
}

function utcMidnight(daysFromNow: number): Date {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysFromNow))
}

d("setVendorRenewalStage (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    process.env.DATABASE_URL = ctx.databaseUrl
    ;({ prisma } = await import("@/lib/db"))
    action = await import("@/lib/actions/vendor-renewal-stage")
    renewals = await import("@/lib/actions/renewals")

    const vOrg = await prisma.organization.create({ data: { name: "Stage Vendor", slug: "stage-vendor" } })
    const fOrg = await prisma.organization.create({ data: { name: "Stage Fac", slug: "stage-fac" } })
    const oOrg = await prisma.organization.create({ data: { name: "Stage Other", slug: "stage-other" } })
    const vendor = await prisma.vendor.create({ data: { name: "Stage Vendor", organizationId: vOrg.id } })
    const otherVendor = await prisma.vendor.create({ data: { name: "Other", organizationId: oOrg.id } })
    const facility = await prisma.facility.create({ data: { name: "Stage Facility", organizationId: fOrg.id } })
    const vendorUser = await prisma.user.create({
      data: { name: "Rep", email: "rep@stage-vendor.test", role: "vendor" },
    })
    const facilityUser = await prisma.user.create({
      data: { name: "Buyer", email: "buyer@stage-fac.test", role: "facility" },
    })
    await prisma.member.create({ data: { organizationId: vOrg.id, userId: vendorUser.id } })
    await prisma.member.create({ data: { organizationId: fOrg.id, userId: facilityUser.id } })
    const otherVendorUser = await prisma.user.create({
      data: { name: "Other Rep", email: "rep@stage-other.test", role: "vendor" },
    })
    await prisma.member.create({ data: { organizationId: oOrg.id, userId: otherVendorUser.id } })
    const a = await prisma.vendorDivision.create({ data: { vendorId: vendor.id, name: "A", code: "A" } })
    const c = await prisma.vendorDivision.create({ data: { vendorId: vendor.id, name: "C", code: "C" } })
    Object.assign(ids, {
      vendor: vendor.id,
      otherVendor: otherVendor.id,
      facility: facility.id,
      vendorUser: vendorUser.id,
      facilityUser: facilityUser.id,
      otherVendorUser: otherVendorUser.id,
      a: a.id,
      c: c.id,
    })
    caller.vendorId = vendor.id
    caller.userId = vendorUser.id
  }, 240_000)

  afterAll(async () => {
    if (ctx) await teardownTestDb(ctx)
  })

  beforeEach(async () => {
    caller.divisionIds = [ids.a]
    caller.readOnly = false
    caller.authUserId = ids.vendorUser
    await prisma.auditLog.deleteMany({})
    await prisma.vendorRenewalStageOverride.deleteMany({})
    await prisma.contract.deleteMany({})
    const contract = (name: string, extra: Record<string, unknown>) =>
      prisma.contract.create({
        data: {
          name,
          vendorId: ids.vendor,
          facilityId: ids.facility,
          contractType: "usage",
          status: "active",
          effectiveDate: utcMidnight(-300),
          expirationDate: utcMidnight(250),
          ...extra,
        },
      })
    ids.inA = (await contract("In A", { vendorDivisionId: ids.a })).id
    ids.undivisioned = (await contract("Undivisioned", {})).id
    ids.inC = (await contract("In C", { vendorDivisionId: ids.c })).id
    ids.expired = (await contract("Expired", { status: "expired", expirationDate: utcMidnight(-5) })).id
    ids.draft = (await contract("Draft", { status: "draft" })).id
    ids.pending = (await contract("Pending", { status: "pending" })).id
    ids.grouped = (
      await contract("Grouped", { vendorId: ids.otherVendor, additionalVendorIds: [ids.vendor] })
    ).id
  })

  async function overrideOf(contractId: string) {
    return prisma.vendorRenewalStageOverride.findUnique({ where: { contractId } })
  }

  it("lets an unrestricted caller set and clear the stage, auditing from and to", async () => {
    caller.divisionIds = undefined
    expect(await action.setVendorRenewalStage({ contractId: ids.inC, stage: "due_90" })).toEqual({
      ok: true,
      data: { stage: "due_90" },
    })
    const row = await overrideOf(ids.inC)
    expect(row).toMatchObject({ stage: "due_90", vendorId: ids.vendor, setByUserId: ids.vendorUser })
    expect(row?.setForExpiration.toISOString().slice(0, 10)).toBe(
      utcMidnight(250).toISOString().slice(0, 10),
    )

    await action.setVendorRenewalStage({ contractId: ids.inC, stage: "due_180" })
    expect(await action.setVendorRenewalStage({ contractId: ids.inC, stage: null })).toEqual({
      ok: true,
      data: { stage: null },
    })
    expect(await overrideOf(ids.inC)).toBeNull()

    const audit = await prisma.auditLog.findMany({
      where: { action: "contract.vendor_renewal_stage_set" },
      orderBy: { createdAt: "asc" },
    })
    expect(audit.map((a) => a.metadata)).toEqual([
      { vendorId: ids.vendor, from: null, to: "due_90" },
      { vendorId: ids.vendor, from: "due_90", to: "due_180" },
      { vendorId: ids.vendor, from: "due_180", to: null },
    ])
  })

  it("lets a restricted caller set it in their division and on an undivisioned contract", async () => {
    expect((await action.setVendorRenewalStage({ contractId: ids.inA, stage: "due_90" })).ok).toBe(true)
    expect(
      (await action.setVendorRenewalStage({ contractId: ids.undivisioned, stage: "due_180" })).ok,
    ).toBe(true)
    expect((await overrideOf(ids.inA))?.stage).toBe("due_90")
    expect((await overrideOf(ids.undivisioned))?.stage).toBe("due_180")
  })

  it.each([
    ["another division's contract", () => ids.inC, /Contract not found/],
    ["a contract the vendor is only secondary on", () => ids.grouped, /Contract not found/],
    ["a missing contract", () => "missing-contract", /Contract not found/],
    ["an expired contract", () => ids.expired, /expired contract cannot be moved/],
    ["a draft contract", () => ids.draft, /Contract not found/],
    ["a pending contract", () => ids.pending, /Contract not found/],
  ])("refuses %s and writes nothing", async (_label, contractId, message) => {
    const res = await action.setVendorRenewalStage({ contractId: contractId(), stage: "due_90" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(message) })
    expect(await prisma.vendorRenewalStageOverride.count()).toBe(0)
    expect(await prisma.auditLog.count()).toBe(0)
  })

  it("refuses a read-only caller", async () => {
    caller.readOnly = true
    const res = await action.setVendorRenewalStage({ contractId: ids.inA, stage: "due_90" })
    expect(res).toMatchObject({ ok: false, error: "Your access is read-only" })
    expect(await prisma.vendorRenewalStageOverride.count()).toBe(0)
  })

  it("refuses the expired stage", async () => {
    const res = await action.setVendorRenewalStage({
      contractId: ids.inA,
      stage: "expired" as unknown as "due_90",
    })
    expect(res.ok).toBe(false)
    expect(await prisma.vendorRenewalStageOverride.count()).toBe(0)
  })

  it("returns the override to the vendor and drops it after the expiration date changes", async () => {
    await action.setVendorRenewalStage({ contractId: ids.inA, stage: "due_90" })
    const before = await renewals.getExpiringContracts({
      vendorId: ids.vendor,
      windowDays: 365,
      includeRenewalStageOverrides: true,
    })
    const moved = before.find((c) => c.id === ids.inA)
    expect(moved?.renewalStageOverride).toMatchObject({ stage: "due_90", vendorId: ids.vendor })
    expect(moved && effectiveVendorRenewalStage(moved)).toBe("due_90")
    expect(before.find((c) => c.id === ids.inC)).toBeUndefined()

    await prisma.contract.update({
      where: { id: ids.inA },
      data: { expirationDate: utcMidnight(260) },
    })
    const after = await renewals.getExpiringContracts({
      vendorId: ids.vendor,
      windowDays: 365,
      includeRenewalStageOverrides: true,
    })
    const renewed = after.find((c) => c.id === ids.inA)
    expect(renewed && effectiveVendorRenewalStage(renewed)).toBe("beyond_180")
  })

  it("never carries the override to the facility or to a read without the flag", async () => {
    await action.setVendorRenewalStage({ contractId: ids.inA, stage: "due_90" })
    caller.authUserId = ids.facilityUser
    const facilityRows = await renewals.getExpiringContracts({ facilityId: ids.facility, windowDays: 365 })
    expect(facilityRows.length).toBeGreaterThan(0)
    for (const row of facilityRows) expect(row).not.toHaveProperty("renewalStageOverride")

    caller.authUserId = ids.vendorUser
    const exportRows = await renewals.getExpiringContracts({ vendorId: ids.vendor, windowDays: 365 })
    for (const row of exportRows) expect(row).not.toHaveProperty("renewalStageOverride")
  })

  it("never shows a previous primary vendor's override after the vendor changes", async () => {
    await action.setVendorRenewalStage({ contractId: ids.inA, stage: "due_90" })
    await prisma.contract.update({
      where: { id: ids.inA },
      data: { vendorId: ids.otherVendor, vendorDivisionId: null },
    })
    caller.authUserId = ids.otherVendorUser
    caller.divisionIds = undefined
    const otherRows = await renewals.getExpiringContracts({
      vendorId: ids.otherVendor,
      windowDays: 365,
      includeRenewalStageOverrides: true,
    })
    const moved = otherRows.find((c) => c.id === ids.inA)
    expect(moved).toBeDefined()
    expect(moved?.renewalStageOverride).toBeNull()
    expect(moved && effectiveVendorRenewalStage(moved)).toBe("beyond_180")
    expect(
      effectiveVendorRenewalStage({
        daysUntilExpiry: 250,
        status: "active",
        vendorId: ids.otherVendor,
        expirationDate: utcMidnight(250),
        renewalStageOverride: {
          stage: "due_90",
          vendorId: ids.vendor,
          setForExpiration: utcMidnight(250).toISOString().slice(0, 10),
        },
      }),
    ).toBe("beyond_180")
  })

  it("removes the override with the contract", async () => {
    await action.setVendorRenewalStage({ contractId: ids.inA, stage: "due_90" })
    await prisma.contract.delete({ where: { id: ids.inA } })
    expect(await prisma.vendorRenewalStageOverride.count()).toBe(0)
  })
})
