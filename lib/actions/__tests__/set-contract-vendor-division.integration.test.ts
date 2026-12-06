import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import { setupTestDb, teardownTestDb } from "@/tests/setup/postgres-testcontainer"

const caller = vi.hoisted(() => ({
  vendorId: "",
  userId: "",
  divisionIds: undefined as string[] | undefined,
  beforeLock: null as null | (() => Promise<void>),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: caller.vendorId },
    user: { id: caller.userId },
    divisionIds: caller.divisionIds,
  })),
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({ vendor: { id: caller.vendorId }, user: { id: caller.userId } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCan: vi.fn(async () => ({ tier: "advanced", side: "vendor" })),
  requireCanMutate: vi.fn(async () => ({ tier: "advanced", side: "vendor" })),
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({ invalidateVendorAnalytics: vi.fn() }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/lib/cog/vendor-cog-recompute", () => ({ rematchVendorCogForVendors: vi.fn(async () => []) }))
vi.mock("@/lib/divisions/division-row-lock", async () => {
  const actual = await vi.importActual<typeof import("@/lib/divisions/division-row-lock")>(
    "@/lib/divisions/division-row-lock",
  )
  return {
    lockVendorDivisionRows: vi.fn(async (...args: Parameters<typeof actual.lockVendorDivisionRows>) => {
      if (caller.beforeLock) await caller.beforeLock()
      return actual.lockVendorDivisionRows(...args)
    }),
  }
})

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let actions: typeof import("@/lib/actions/vendor-divisions")
let guard: typeof import("@/lib/divisions/delete-guard")

const ids = {
  vendor: "",
  otherVendor: "",
  facility: "",
  user: "",
  a: "",
  b: "",
  c: "",
  contract: "",
  undivisioned: "",
  inC: "",
  grouped: "",
}

async function divisionOf(id: string) {
  return (await prisma.contract.findUniqueOrThrow({ where: { id } })).vendorDivisionId
}

d("setContractVendorDivision for a restricted vendor (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    process.env.DATABASE_URL = ctx.databaseUrl
    ;({ prisma } = await import("@/lib/db"))
    actions = await import("@/lib/actions/vendor-divisions")
    guard = await import("@/lib/divisions/delete-guard")

    const org = await prisma.organization.create({ data: { name: "Div Vendor", slug: "div-vendor" } })
    const facOrg = await prisma.organization.create({ data: { name: "Div Fac", slug: "div-fac" } })
    const otherOrg = await prisma.organization.create({ data: { name: "Other", slug: "div-other" } })
    const vendor = await prisma.vendor.create({ data: { name: "Div Vendor", organizationId: org.id } })
    const otherVendor = await prisma.vendor.create({ data: { name: "Other Vendor", organizationId: otherOrg.id } })
    const facility = await prisma.facility.create({ data: { name: "Div Facility", organizationId: facOrg.id } })
    const user = await prisma.user.create({
      data: { name: "Rep", email: "rep@div-vendor.test", role: "vendor" },
    })
    const division = (name: string, code: string) =>
      prisma.vendorDivision.create({ data: { vendorId: vendor.id, name, code } })
    const [a, b, c] = await Promise.all([division("A", "A"), division("B", "B"), division("C", "C")])
    Object.assign(ids, {
      vendor: vendor.id,
      otherVendor: otherVendor.id,
      facility: facility.id,
      user: user.id,
      a: a.id,
      b: b.id,
      c: c.id,
    })
    caller.vendorId = vendor.id
    caller.userId = user.id
  }, 240_000)

  afterAll(async () => {
    if (ctx) await teardownTestDb(ctx)
  })

  beforeEach(async () => {
    caller.divisionIds = [ids.a, ids.b]
    caller.beforeLock = null
    await prisma.alert.deleteMany({})
    await prisma.pendingContract.deleteMany({})
    await prisma.auditLog.deleteMany({})
    await prisma.contract.deleteMany({})
    const contract = (name: string, extra: Record<string, unknown>) =>
      prisma.contract.create({
        data: {
          name,
          vendorId: ids.vendor,
          facilityId: ids.facility,
          contractType: "usage",
          status: "active",
          effectiveDate: new Date("2026-01-01"),
          expirationDate: new Date("2028-12-31"),
          ...extra,
        },
      })
    ids.contract = (await contract("In A", { vendorDivisionId: ids.a })).id
    ids.undivisioned = (await contract("Undivisioned", {})).id
    ids.inC = (await contract("In C", { vendorDivisionId: ids.c })).id
    ids.grouped = (
      await prisma.contract.create({
        data: {
          name: "Grouped",
          vendorId: ids.otherVendor,
          additionalVendorIds: [ids.vendor],
          facilityId: ids.facility,
          contractType: "usage",
          status: "active",
          effectiveDate: new Date("2026-01-01"),
          expirationDate: new Date("2028-12-31"),
        },
      })
    ).id
  })

  it("moves A to B, audits it, and carries the approved submission and its decision alert", async () => {
    const pending = await prisma.pendingContract.create({
      data: {
        vendorId: ids.vendor,
        vendorName: "Div Vendor",
        facilityId: ids.facility,
        facilityName: "Div Facility",
        contractName: "In A",
        status: "approved",
        approvedContractId: ids.contract,
        vendorDivisionId: ids.a,
        reviewedAt: new Date(),
      },
    })
    const alert = await prisma.alert.create({
      data: {
        portalType: "vendor",
        alertType: "submission_decision",
        title: "approved",
        vendorId: ids.vendor,
        metadata: { pending_contract_id: pending.id, vendor_division_id: ids.a, dedupeKey: "k" },
      },
    })

    const res = await actions.setContractVendorDivision({ contractId: ids.contract, vendorDivisionId: ids.b })
    expect(res).toEqual({
      ok: true,
      data: { contractId: ids.contract, vendorDivisionId: ids.b, refreshIncomplete: false },
    })
    expect(await divisionOf(ids.contract)).toBe(ids.b)
    expect(
      (await prisma.pendingContract.findUniqueOrThrow({ where: { id: pending.id } })).vendorDivisionId,
    ).toBe(ids.b)
    const movedAlert = await prisma.alert.findUniqueOrThrow({ where: { id: alert.id } })
    expect(movedAlert.metadata).toEqual({
      pending_contract_id: pending.id,
      vendor_division_id: ids.b,
      dedupeKey: "k",
    })
    const audit = await prisma.auditLog.findMany({ where: { action: "contract.division_set" } })
    expect(audit).toHaveLength(1)
    expect(audit[0].metadata).toMatchObject({
      from: ids.a,
      to: ids.b,
      restricted: true,
      movedSubmissionIds: [pending.id],
      movedAlertIds: [alert.id],
    })
  })

  it.each([
    ["clearing", () => ids.contract, () => null, /every division/],
    ["an undivisioned source", () => ids.undivisioned, () => ids.b, /every division can see/],
    ["a foreign target", () => ids.contract, () => ids.c, /your own divisions/],
    ["a foreign source", () => ids.inC, () => ids.a, /Contract not found/],
    ["a contract the vendor is only secondary on", () => ids.grouped, () => ids.a, /Contract not found/],
  ])("refuses %s and leaves the row unchanged", async (_label, contractId, target, message) => {
    const before = await divisionOf(contractId())
    const res = await actions.setContractVendorDivision({
      contractId: contractId(),
      vendorDivisionId: target(),
    })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(message) })
    expect(await divisionOf(contractId())).toBe(before)
    expect(await prisma.auditLog.count()).toBe(0)
  })

  it("refuses a stale read: a concurrent move before the write gives the changed message", async () => {
    caller.beforeLock = async () => {
      caller.beforeLock = null
      await prisma.contract.update({ where: { id: ids.contract }, data: { vendorDivisionId: ids.b } })
    }
    const res = await actions.setContractVendorDivision({ contractId: ids.contract, vendorDivisionId: ids.b })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/changed since you opened it/) })
    expect(await divisionOf(ids.contract)).toBe(ids.b)
    expect(await prisma.auditLog.count()).toBe(0)
  })

  it("serializes with a division delete: a move waits for the delete and then finds no division", async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((r) => {
      release = r
    })
    let locked: () => void = () => {}
    const lockTaken = new Promise<void>((r) => {
      locked = r
    })
    const deletion = prisma.$transaction(
      async (tx) => {
        await guard.assertDivisionsDeletable(tx, ids.vendor, [ids.b])
        locked()
        await held
        await tx.vendorDivision.deleteMany({ where: { id: ids.b, vendorId: ids.vendor } })
      },
      { timeout: 20_000 },
    )
    await lockTaken
    let settled = false
    const move = actions
      .setContractVendorDivision({ contractId: ids.contract, vendorDivisionId: ids.b })
      .then((r) => {
        settled = true
        return r
      })
    await new Promise((r) => setTimeout(r, 500))
    expect(settled).toBe(false)
    release()
    await deletion
    const res = await move
    expect(res).toEqual({ ok: false, error: "Division not found" })
    expect(await divisionOf(ids.contract)).toBe(ids.a)
    await prisma.vendorDivision.create({ data: { id: ids.b, vendorId: ids.vendor, name: "B", code: "B" } })
  })
})
