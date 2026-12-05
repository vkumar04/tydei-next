import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import { setupTestDb, teardownTestDb } from "@/tests/setup/postgres-testcontainer"

const caller = vi.hoisted(() => ({
  vendorId: "",
  vendorUserId: "",
  facilityId: "",
  facilityUserId: "",
  authUserId: "",
  divisionIds: undefined as string[] | undefined,
}))

const notify = vi.hoisted(() => ({
  facility: vi.fn(async () => ({ sent: 1 })),
  vendor: vi.fn(async () => ({ sent: 1 })),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => caller.divisionIds),
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: caller.vendorId, name: "Draft Vendor" },
    user: { id: caller.vendorUserId },
    divisionIds: caller.divisionIds,
  })),
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: caller.facilityId, name: "Lighthouse Surgical Center" },
    user: { id: caller.facilityUserId },
  })),
  requireVendor: vi.fn(async () => ({
    vendor: { id: caller.vendorId, name: "Draft Vendor" },
    user: { id: caller.vendorUserId },
  })),
  requireAuth: vi.fn(async () => ({ user: { id: caller.authUserId } })),
}))

vi.mock("@/lib/actions/notifications", () => ({
  notifyFacilityOfPendingContract: notify.facility,
  notifyVendorOfPendingDecision: notify.vendor,
}))

vi.mock("@/lib/s3", () => ({
  generatePresignedUploadUrl: vi.fn(async () => "https://upload.invalid"),
  generatePresignedDownloadUrl: vi.fn(async () => "https://download.invalid"),
  deleteObject: vi.fn(async () => undefined),
}))

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let pending: typeof import("@/lib/actions/pending-contracts")
let merged: typeof import("@/lib/actions/contracts/merged-list")
let uploads: typeof import("@/lib/actions/uploads")

const ids = { vendor: "", facility: "", vendorUser: "", facilityUser: "" }

function asVendor() {
  caller.authUserId = ids.vendorUser
}

function asFacility() {
  caller.authUserId = ids.facilityUser
}

function expectOk<T>(result: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`)
  return result.data
}

const TERM = {
  termName: "Spend rebate",
  termType: "spend_rebate",
  appliesTo: "all_products",
  tiers: [{ tierNumber: 1, spendMin: 0, rebateType: "percent_of_spend", rebateValue: 2 }],
}

d("vendor submission drafts never reach the facility (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    process.env.DATABASE_URL = ctx.databaseUrl
    ;({ prisma } = await import("@/lib/db"))
    pending = await import("@/lib/actions/pending-contracts")
    merged = await import("@/lib/actions/contracts/merged-list")
    uploads = await import("@/lib/actions/uploads")

    const vendorOrg = await prisma.organization.create({
      data: { name: "Draft Vendor Org", slug: "draft-vendor-org" },
    })
    const facilityOrg = await prisma.organization.create({
      data: { name: "Lighthouse Org", slug: "lighthouse-org" },
    })
    const vendor = await prisma.vendor.create({
      data: { name: "Draft Vendor", organizationId: vendorOrg.id },
    })
    const facility = await prisma.facility.create({
      data: { name: "Lighthouse Surgical Center", organizationId: facilityOrg.id },
    })
    const vendorUser = await prisma.user.create({
      data: { name: "Vendor Rep", email: "rep@draft-vendor.test", role: "vendor" },
    })
    const facilityUser = await prisma.user.create({
      data: { name: "Facility Buyer", email: "buyer@lighthouse.test", role: "facility" },
    })
    await prisma.member.create({ data: { organizationId: vendorOrg.id, userId: vendorUser.id } })
    await prisma.member.create({
      data: { organizationId: facilityOrg.id, userId: facilityUser.id },
    })
    Object.assign(ids, {
      vendor: vendor.id,
      facility: facility.id,
      vendorUser: vendorUser.id,
      facilityUser: facilityUser.id,
    })
    caller.vendorId = vendor.id
    caller.vendorUserId = vendorUser.id
    caller.facilityId = facility.id
    caller.facilityUserId = facilityUser.id
  }, 240_000)

  afterAll(async () => {
    if (ctx) await teardownTestDb(ctx)
  })

  beforeEach(async () => {
    await prisma.pendingContract.deleteMany({})
    notify.facility.mockClear()
    notify.vendor.mockClear()
    caller.divisionIds = undefined
  })

  async function saveDraft(extra: Record<string, unknown> = {}) {
    return pending.savePendingContractDraft({
      contractName: "Draft knee pricing",
      facilityId: ids.facility,
      documents: [{ name: "draft.pdf", url: `contracts/${ids.vendorUser}/draft.pdf` }],
      ...extra,
    })
  }

  it("saves a draft with light validation and does not notify the facility", async () => {
    const saved = expectOk(await saveDraft())
    const row = await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })
    expect(row.status).toBe("draft")
    expect(row.effectiveDate).toBeNull()
    expect(row.facilityId).toBe(ids.facility)
    expect(notify.facility).not.toHaveBeenCalled()

    const noName = await pending.savePendingContractDraft({ contractName: "  " })
    expect(noName.ok).toBe(false)
  })

  it("keeps a draft off every facility read: pending list, merged list, review actions and documents", async () => {
    const saved = expectOk(await saveDraft())

    const facilityPending = await pending.getFacilityPendingContracts()
    expect(facilityPending.map((p) => p.id)).not.toContain(saved.id)

    const mergedRows = await merged.getMergedContracts()
    expect(mergedRows.map((r) => r.id)).not.toContain(`vendor:${saved.id}`)

    const row = await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })
    await expect(
      pending.approvePendingContract(saved.id, undefined, row.submittedAt.toISOString()),
    ).rejects.toThrow()
    await expect(
      pending.rejectPendingContract(saved.id, "x", "no", row.submittedAt.toISOString()),
    ).rejects.toThrow()

    asFacility()
    const facilityDownload = await uploads.getDownloadUrlSafe(
      `contracts/${ids.vendorUser}/draft.pdf`,
    )
    expect(facilityDownload.ok).toBe(false)

    asVendor()
    const vendorDownload = await uploads.getDownloadUrlSafe(`contracts/${ids.vendorUser}/draft.pdf`)
    expect(vendorDownload.ok).toBe(true)

    const vendorPending = await pending.getVendorPendingContracts()
    expect(vendorPending.map((p) => p.id)).toContain(saved.id)
  })

  it("refuses to submit an incomplete draft and keeps it hidden", async () => {
    const saved = expectOk(await saveDraft({ terms: [{ ...TERM, tiers: [] }] }))
    const noDates = await pending.submitPendingContractDraft(saved.id)
    expect(noDates).toMatchObject({ ok: false, error: expect.stringMatching(/effective and expiration dates/) })

    await prisma.pendingContract.update({
      where: { id: saved.id },
      data: { effectiveDate: new Date("2027-01-01"), expirationDate: new Date("2029-12-31") },
    })
    const noTiers = await pending.submitPendingContractDraft(saved.id)
    expect(noTiers).toMatchObject({ ok: false, error: expect.stringMatching(/has no tiers/) })

    const row = await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })
    expect(row.status).toBe("draft")
    expect(notify.facility).not.toHaveBeenCalled()
    expect((await pending.getFacilityPendingContracts()).map((p) => p.id)).not.toContain(saved.id)
  })

  it("submits a complete draft: status submitted, submittedAt moves, facility notified and can see it", async () => {
    const saved = expectOk(
      await saveDraft({
        contractType: "usage",
        effectiveDate: "2027-01-01",
        expirationDate: "2029-12-31",
        terms: [TERM],
      }),
    )
    const before = await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })
    await new Promise((r) => setTimeout(r, 15))

    const submitted = expectOk(await pending.submitPendingContractDraft(saved.id))
    expect(submitted.status).toBe("submitted")

    const after = await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })
    expect(after.status).toBe("submitted")
    expect(after.submittedAt.getTime()).toBeGreaterThan(before.submittedAt.getTime())
    expect(notify.facility).toHaveBeenCalledTimes(1)
    expect((await pending.getFacilityPendingContracts()).map((p) => p.id)).toContain(saved.id)

    const again = await pending.submitPendingContractDraft(saved.id)
    expect(again.ok).toBe(false)
    expect(notify.facility).toHaveBeenCalledTimes(1)
  })

  it("locks the row: an edit that lands between validate and flip cannot produce a submitted row with incomplete terms", async () => {
    const saved = expectOk(
      await saveDraft({
        contractType: "usage",
        effectiveDate: "2027-01-01",
        expirationDate: "2029-12-31",
        terms: [TERM],
      }),
    )
    let submit: ReturnType<typeof pending.submitPendingContractDraft> | null = null
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pending_contract WHERE id = ${saved.id} FOR UPDATE`
      submit = pending.submitPendingContractDraft(saved.id)
      await new Promise((r) => setTimeout(r, 300))
      await tx.pendingContract.update({
        where: { id: saved.id },
        data: { terms: [{ ...TERM, tiers: [] }] },
      })
    })
    const result = await submit!
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/has no tiers/) })
    const row = await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })
    expect(row.status).toBe("draft")
    expect(notify.facility).not.toHaveBeenCalled()
  })

  it("auto-activates a submitted draft on a two-way connection once, and refuses a second submit", async () => {
    await prisma.connection.create({
      data: {
        facilityId: ids.facility,
        facilityName: "Lighthouse Surgical Center",
        vendorId: ids.vendor,
        vendorName: "Draft Vendor",
        status: "accepted",
        inviteType: "vendor_to_facility",
        invitedBy: ids.vendorUser,
        invitedByEmail: "rep@draft-vendor.test",
        expiresAt: new Date("2030-01-01"),
        mode: "two_way",
        autoActivateContracts: true,
      },
    })
    try {
      const saved = expectOk(
        await saveDraft({
          contractType: "usage",
          effectiveDate: "2027-01-01",
          expirationDate: "2029-12-31",
          terms: [TERM],
        }),
      )
      const submitted = expectOk(await pending.submitPendingContractDraft(saved.id))
      expect(submitted.status).toBe("approved")

      const row = await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })
      expect(row.status).toBe("approved")
      expect(row.approvedContractId).not.toBeNull()
      expect(
        await prisma.contract.count({ where: { vendorId: ids.vendor, name: "Draft knee pricing" } }),
      ).toBe(1)
      expect(notify.facility).not.toHaveBeenCalled()

      const again = await pending.submitPendingContractDraft(saved.id)
      expect(again.ok).toBe(false)
      expect(
        await prisma.contract.count({ where: { vendorId: ids.vendor, name: "Draft knee pricing" } }),
      ).toBe(1)
    } finally {
      await prisma.connection.deleteMany({ where: { vendorId: ids.vendor } })
    }
  })

  it("refuses a draft whose pricing data is a prospective proposal payload", async () => {
    const result = await saveDraft({ pricingData: { kind: "vendor_proposal" } })
    expect(result.ok).toBe(false)
  })

  it("never submits a prospective proposal row and resubmit refuses drafts", async () => {
    const proposal = await prisma.pendingContract.create({
      data: {
        vendorId: ids.vendor,
        vendorName: "Draft Vendor",
        facilityId: ids.facility,
        contractName: "Proposal",
        status: "draft",
        effectiveDate: new Date("2027-01-01"),
        expirationDate: new Date("2029-12-31"),
        pricingData: { kind: "vendor_proposal" },
      },
    })
    const result = await pending.submitPendingContractDraft(proposal.id)
    expect(result.ok).toBe(false)
    expect((await prisma.pendingContract.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe(
      "draft",
    )
    expect((await pending.getVendorPendingContracts()).map((p) => p.id)).not.toContain(proposal.id)

    const saved = expectOk(await saveDraft())
    await expect(pending.resubmitPendingContract(saved.id)).rejects.toThrow(/draft/)
    await expect(pending.withdrawPendingContract(saved.id)).rejects.toThrow(/Delete a draft/)
    expect((await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })).status).toBe(
      "draft",
    )
    expect(notify.facility).not.toHaveBeenCalled()
  })

  it("scopes drafts by vendor division", async () => {
    const divA = await prisma.vendorDivision.create({
      data: { vendorId: ids.vendor, name: "Recon", code: "RECON" },
    })
    const divB = await prisma.vendorDivision.create({
      data: { vendorId: ids.vendor, name: "Spine", code: "SPINE" },
    })
    caller.divisionIds = [divA.id]
    const saved = expectOk(await saveDraft())
    expect(
      (await prisma.pendingContract.findUniqueOrThrow({ where: { id: saved.id } })).vendorDivisionId,
    ).toBe(divA.id)

    const foreign = await pending.savePendingContractDraft({
      contractName: "Other division",
      vendorDivisionId: divB.id,
    })
    expect(foreign.ok).toBe(false)

    caller.divisionIds = [divB.id]
    const blocked = await pending.submitPendingContractDraft(saved.id)
    expect(blocked.ok).toBe(false)
    expect((await pending.getVendorPendingContracts()).map((p) => p.id)).not.toContain(saved.id)
  })
})
