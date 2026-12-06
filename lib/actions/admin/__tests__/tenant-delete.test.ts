import { afterEach, describe, expect, it, vi, beforeEach } from "vitest"
import {
  FACILITY_RELATION_POLICY,
  VENDOR_RELATION_POLICY,
} from "@/lib/admin/tenant-delete"

const { tx, transaction, logAudit, outerFacility, outerVendor, countOpenSubs } = vi.hoisted(() => {
  const tx = {
    facility: { findUnique: vi.fn(), delete: vi.fn() },
    vendor: { findUnique: vi.fn(), delete: vi.fn() },
    member: { count: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    featureFlag: { deleteMany: vi.fn() },
    facilityAssignment: { deleteMany: vi.fn() },
    rebateInsightCache: { deleteMany: vi.fn() },
    vendorAlias: { deleteMany: vi.fn() },
    vendorRenewalStageOverride: { deleteMany: vi.fn() },
    vendorCogRecord: { count: vi.fn() },
    contractChangeProposal: { count: vi.fn() },
    tieInBundleMember: { count: vi.fn() },
    session: { updateMany: vi.fn(), deleteMany: vi.fn() },
    invitation: { deleteMany: vi.fn() },
    organization: { delete: vi.fn() },
  }
  const transaction = vi.fn(
    async (fn: (t: typeof tx) => unknown, _opts?: unknown) => fn(tx),
  )
  return {
    tx,
    transaction,
    logAudit: vi.fn(),
    outerFacility: vi.fn(),
    outerVendor: vi.fn(),
    countOpenSubs: vi.fn(),
  }
})

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ user: { id: "admin-1" } }),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: transaction,
    facility: { findUnique: outerFacility },
    vendor: { findUnique: outerVendor },
  },
}))
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }))
vi.mock("@/lib/billing/stripe-customer", () => ({ countOrgOpenSubscriptions: countOpenSubs }))
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { adminDeleteFacility } from "@/lib/actions/admin/facilities"
import { adminDeleteVendor } from "@/lib/actions/admin/vendors"

function zeroCounts<K extends string>(policy: Record<K, unknown>): Record<K, number> {
  return Object.fromEntries(Object.keys(policy).map((k) => [k, 0])) as Record<K, number>
}

function facility(overrides: Partial<Record<keyof typeof FACILITY_RELATION_POLICY, number>> = {}) {
  return {
    name: "Empty Clinic",
    organizationId: "org-1",
    _count: { ...zeroCounts(FACILITY_RELATION_POLICY), ...overrides },
  }
}

function vendor(overrides: Partial<Record<keyof typeof VENDOR_RELATION_POLICY, number>> = {}) {
  return {
    name: "Empty Vendor",
    organizationId: "org-v",
    _count: { ...zeroCounts(VENDOR_RELATION_POLICY), ...overrides },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("STRIPE_SECRET_KEY", "")
  tx.member.count.mockResolvedValue(0)
  tx.member.findMany.mockResolvedValue([])
  tx.vendorCogRecord.count.mockResolvedValue(0)
  tx.contractChangeProposal.count.mockResolvedValue(0)
  tx.tieInBundleMember.count.mockResolvedValue(0)
  tx.invitation.deleteMany.mockResolvedValue({ count: 2 })
  tx.facility.findUnique.mockResolvedValue(facility())
  tx.vendor.findUnique.mockResolvedValue(vendor())
  outerFacility.mockResolvedValue({ name: "Empty Clinic", organizationId: "org-1" })
  outerVendor.mockResolvedValue({ name: "Empty Vendor", organizationId: "org-v" })
  countOpenSubs.mockResolvedValue(0)
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
})

function errorOf(result: { ok: boolean; error?: string }): string {
  expect(result.ok).toBe(false)
  return result.error ?? ""
}

describe("adminDeleteFacility", () => {
  it("refuses without the exact facility name as confirmation", async () => {
    const result = await adminDeleteFacility({ id: "f-1", confirmName: "empty clinic" })
    expect(errorOf(result)).toMatch(/type the facility name "Empty Clinic"/)
    expect(tx.facility.delete).not.toHaveBeenCalled()
  })

  it("refuses a bare id call with no confirmation at all", async () => {
    const result = await adminDeleteFacility("f-1" as never)
    expect(result.ok).toBe(false)
    expect(transaction).not.toHaveBeenCalled()
  })

  it("counts every classified relation inside the transaction", async () => {
    await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" })
    const select = tx.facility.findUnique.mock.calls[0][0].select._count.select
    expect(Object.keys(select).sort()).toEqual(Object.keys(FACILITY_RELATION_POLICY).sort())
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: "Serializable" })
  })

  it("lists every blocker, including the cascades that used to be silent", async () => {
    tx.facility.findUnique.mockResolvedValue(
      facility({ contractFacilities: 1, facilityAssignments: 2, pricingFiles: 3, alerts: 4 }),
    )
    const message = errorOf(await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" }))
    expect(message).toContain("1 multi-facility contract participation(s)")
    expect(message).not.toContain("facility assignment")
    expect(message).toContain("3 pricing file(s)")
    expect(message).toContain("4 alert(s)")
    expect(message).toMatch(/Inactive/)
    expect(tx.facility.delete).not.toHaveBeenCalled()
    expect(tx.organization.delete).not.toHaveBeenCalled()
  })

  it("blocks while the organization still has active members", async () => {
    tx.member.count.mockResolvedValue(2)
    const message = errorOf(await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" }))
    expect(message).toContain("2 active user(s)")
    expect(tx.member.count).toHaveBeenCalledWith({
      where: { organizationId: "org-1", user: { deactivatedAt: null } },
    })
    expect(tx.facility.delete).not.toHaveBeenCalled()
  })

  it("unlinks deactivated members and revokes their sessions instead of blocking", async () => {
    tx.member.findMany.mockResolvedValue([
      { id: "m-1", userId: "u-1" },
      { id: "m-2", userId: "u-2" },
    ])
    const result = await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" })
    expect(result.ok).toBe(true)
    expect(tx.member.findMany).toHaveBeenCalledWith({
      where: { organizationId: "org-1", user: { deactivatedAt: { not: null } } },
      select: { id: true, userId: true },
    })
    expect(tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: { in: ["u-1", "u-2"] } } })
    expect(tx.member.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["m-1", "m-2"] } } })
    expect(tx.member.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.organization.delete.mock.invocationCallOrder[0],
    )
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ deactivatedMembersUnlinked: 2 }),
      }),
    )
  })

  it("removes user facility assignments as cleanup", async () => {
    tx.facility.findUnique.mockResolvedValue(facility({ facilityAssignments: 3 }))
    const result = await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" })
    expect(result.ok).toBe(true)
    expect(tx.facilityAssignment.deleteMany).toHaveBeenCalledWith({ where: { facilityId: "f-1" } })
  })

  it("blocks on vendor COG rows that name the facility through a plain column", async () => {
    tx.vendorCogRecord.count.mockResolvedValue(4)
    const message = errorOf(await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" }))
    expect(message).toContain("4 vendor COG record(s) naming this facility")
    expect(tx.vendorCogRecord.count).toHaveBeenCalledWith({ where: { facilityId: "f-1" } })
    expect(tx.facility.delete).not.toHaveBeenCalled()
  })

  it("skips the Stripe check when Stripe is not configured", async () => {
    const result = await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" })
    expect(result.ok).toBe(true)
    expect(countOpenSubs).not.toHaveBeenCalled()
  })

  it("blocks while the organization has an open Stripe subscription", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    countOpenSubs.mockResolvedValue(1)
    const message = errorOf(await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" }))
    expect(countOpenSubs).toHaveBeenCalledWith(expect.anything(), "org-1")
    expect(message).toContain("1 open Stripe subscription(s)")
    expect(transaction).not.toHaveBeenCalled()
  })

  it("blocks with a clear message when Stripe cannot be reached", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    countOpenSubs.mockRejectedValue(new Error("network"))
    const message = errorOf(await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" }))
    expect(message).toMatch(/billing couldn't be verified/)
    expect(transaction).not.toHaveBeenCalled()
  })

  it("deletes once Stripe confirms no open subscription", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    const result = await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" })
    expect(result.ok).toBe(true)
    expect(countOpenSubs).toHaveBeenCalled()
  })

  it("deletes an empty facility with its organization, invitations and cleanup rows in one transaction", async () => {
    tx.facility.findUnique.mockResolvedValue(facility({ featureFlags: 1, rebateInsightCaches: 5 }))
    const result = await adminDeleteFacility({ id: "f-1", confirmName: " Empty Clinic " })
    expect(result).toEqual({ ok: true, data: { id: "f-1" } })
    expect(tx.featureFlag.deleteMany).toHaveBeenCalledWith({ where: { facilityId: "f-1" } })
    expect(tx.rebateInsightCache.deleteMany).toHaveBeenCalledWith({ where: { facilityId: "f-1" } })
    expect(tx.facility.delete).toHaveBeenCalledWith({ where: { id: "f-1" } })
    expect(tx.session.updateMany).toHaveBeenCalledWith({
      where: { activeOrganizationId: "org-1" },
      data: { activeOrganizationId: null },
    })
    expect(tx.invitation.deleteMany).toHaveBeenCalledWith({ where: { organizationId: "org-1" } })
    expect(tx.organization.delete).toHaveBeenCalledWith({ where: { id: "org-1" } })
    expect(tx.facility.delete.mock.invocationCallOrder[0]).toBeLessThan(
      tx.organization.delete.mock.invocationCallOrder[0],
    )
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "facility.deleted",
        entityId: "f-1",
        metadata: {
          name: "Empty Clinic",
          organizationId: "org-1",
          invitationsRemoved: 2,
          deactivatedMembersUnlinked: 0,
        },
      }),
    )
  })

  it("skips organization cleanup for a catalog-only facility", async () => {
    tx.facility.findUnique.mockResolvedValue({ ...facility(), organizationId: null })
    outerFacility.mockResolvedValue({ name: "Empty Clinic", organizationId: null })
    const result = await adminDeleteFacility({ id: "f-1", confirmName: "Empty Clinic" })
    expect(result.ok).toBe(true)
    expect(tx.member.count).not.toHaveBeenCalled()
    expect(tx.organization.delete).not.toHaveBeenCalled()
  })

  it("reports a missing facility as an error result", async () => {
    outerFacility.mockResolvedValue(null)
    expect(errorOf(await adminDeleteFacility({ id: "nope", confirmName: "x" }))).toBe(
      "Facility not found",
    )
  })
})

describe("adminDeleteVendor", () => {
  it("refuses without the exact vendor name as confirmation", async () => {
    const message = errorOf(await adminDeleteVendor({ id: "v-1", confirmName: "Wrong" }))
    expect(message).toMatch(/type the vendor name "Empty Vendor"/)
    expect(tx.vendor.delete).not.toHaveBeenCalled()
  })

  it("lists blockers the old check missed", async () => {
    tx.vendor.findUnique.mockResolvedValue(
      vendor({ pricingFiles: 1, vendorCogRecords: 2, divisions: 1, pendingContracts: 3 }),
    )
    const message = errorOf(await adminDeleteVendor({ id: "v-1", confirmName: "Empty Vendor" }))
    expect(message).toContain("1 pricing file(s)")
    expect(message).toContain("2 vendor COG record(s)")
    expect(message).toContain("1 division(s)")
    expect(message).toContain("3 contract submission(s)")
    expect(tx.vendor.delete).not.toHaveBeenCalled()
  })

  it("blocks while the vendor organization has active members", async () => {
    tx.member.count.mockResolvedValue(1)
    const message = errorOf(await adminDeleteVendor({ id: "v-1", confirmName: "Empty Vendor" }))
    expect(message).toContain("1 active user(s)")
  })

  it("blocks on tie-in bundle memberships that name the vendor through a plain column", async () => {
    tx.tieInBundleMember.count.mockResolvedValue(2)
    const message = errorOf(await adminDeleteVendor({ id: "v-1", confirmName: "Empty Vendor" }))
    expect(message).toContain("2 tie-in bundle membership(s)")
    expect(tx.tieInBundleMember.count).toHaveBeenCalledWith({ where: { vendorId: "v-1" } })
    expect(tx.vendor.delete).not.toHaveBeenCalled()
  })

  it("blocks while the vendor organization has an open Stripe subscription", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x")
    countOpenSubs.mockResolvedValue(2)
    const message = errorOf(await adminDeleteVendor({ id: "v-1", confirmName: "Empty Vendor" }))
    expect(message).toContain("2 open Stripe subscription(s)")
    expect(countOpenSubs).toHaveBeenCalledWith(expect.anything(), "org-v")
  })

  it("unlinks deactivated vendor members on delete", async () => {
    tx.member.findMany.mockResolvedValue([{ id: "m-9", userId: "u-9" }])
    const result = await adminDeleteVendor({ id: "v-1", confirmName: "Empty Vendor" })
    expect(result.ok).toBe(true)
    expect(tx.member.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["m-9"] } } })
    expect(tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: { in: ["u-9"] } } })
  })

  it("deletes an empty vendor with its aliases and organization", async () => {
    tx.vendor.findUnique.mockResolvedValue(vendor({ aliases: 3 }))
    const result = await adminDeleteVendor({ id: "v-1", confirmName: "Empty Vendor" })
    expect(result).toEqual({ ok: true, data: { id: "v-1" } })
    expect(tx.vendorAlias.deleteMany).toHaveBeenCalledWith({ where: { vendorId: "v-1" } })
    expect(tx.vendorRenewalStageOverride.deleteMany).toHaveBeenCalledWith({
      where: { vendorId: "v-1" },
    })
    expect(tx.vendor.delete).toHaveBeenCalledWith({ where: { id: "v-1" } })
    expect(tx.organization.delete).toHaveBeenCalledWith({ where: { id: "org-v" } })
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: "Serializable" })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "vendor.deleted", entityId: "v-1" }),
    )
  })
})
