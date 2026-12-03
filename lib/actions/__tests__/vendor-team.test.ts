import { describe, it, expect, vi, beforeEach } from "vitest"
import { APIError } from "better-auth/api"

const {
  requireVendorMock,
  requireCanMock,
  memberFindManyMock,
  invitationFindManyMock,
  invitationFindFirstMock,
  createInvitationMock,
  cancelInvitationMock,
  logAuditMock,
} = vi.hoisted(() => ({
  requireVendorMock: vi.fn(),
  requireCanMock: vi.fn(),
  memberFindManyMock: vi.fn(),
  invitationFindManyMock: vi.fn(),
  invitationFindFirstMock: vi.fn(),
  createInvitationMock: vi.fn(),
  cancelInvitationMock: vi.fn(),
  logAuditMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    member: { findMany: memberFindManyMock },
    invitation: { findMany: invitationFindManyMock, findFirst: invitationFindFirstMock },
  },
}))
vi.mock("@/lib/auth-server", () => ({
  auth: { api: { createInvitation: createInvitationMock, cancelInvitation: cancelInvitationMock } },
}))
vi.mock("@/lib/actions/auth", () => ({ requireVendor: requireVendorMock }))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCan: requireCanMock }))
vi.mock("@/lib/audit", () => ({ logAudit: logAuditMock }))
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => ({ success: true }) }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import {
  cancelVendorInvitation,
  getVendorTeam,
  inviteVendorMember,
  resendVendorInvitation,
} from "@/lib/actions/vendor-team"

class AccessDeniedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AccessDeniedError"
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  requireCanMock.mockResolvedValue({ tier: "super", side: "vendor" })
  requireVendorMock.mockResolvedValue({
    user: { id: "user-1" },
    vendor: { id: "vendor-1", organizationId: "org-vendor-1" },
  })
})

describe("getVendorTeam", () => {
  it("reads members and pending invitations of the session vendor's organization only", async () => {
    memberFindManyMock.mockResolvedValue([
      {
        id: "m1",
        role: "owner",
        accessTier: "super",
        createdAt: new Date("2026-01-01"),
        user: { id: "u1", name: "Owner", email: "owner@example.com" },
      },
    ])
    invitationFindManyMock.mockResolvedValue([
      {
        id: "inv-1",
        email: "new@example.com",
        role: "member",
        expiresAt: new Date("2000-01-01"),
        createdAt: new Date("1999-12-30"),
      },
    ])

    const team = await getVendorTeam()

    expect(requireCanMock).toHaveBeenCalledWith("settings.view")
    expect(memberFindManyMock.mock.calls[0][0].where).toEqual({ organizationId: "org-vendor-1" })
    expect(invitationFindManyMock.mock.calls[0][0].where).toEqual({
      organizationId: "org-vendor-1",
      status: "pending",
    })
    expect(team.invitations[0]).toMatchObject({ id: "inv-1", expired: true })
  })
})

describe("inviteVendorMember", () => {
  it("is refused without members.manage and never calls better-auth", async () => {
    requireCanMock.mockRejectedValue(new AccessDeniedError("Managing members requires a Super User"))
    const result = await inviteVendorMember({ email: "x@example.com" })
    expect(result).toEqual({ ok: false, error: "Managing members requires a Super User" })
    expect(createInvitationMock).not.toHaveBeenCalled()
  })

  it("invites into the session organization with the least-privileged default role", async () => {
    createInvitationMock.mockResolvedValue({ id: "inv-2" })
    const result = await inviteVendorMember({ email: "New@Example.com" })
    expect(result).toEqual({ ok: true, data: { email: "new@example.com" } })
    expect(createInvitationMock.mock.calls[0][0].body).toEqual({
      email: "new@example.com",
      role: "member",
      organizationId: "org-vendor-1",
    })
    expect(logAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "vendor.member_invited", entityId: "vendor-1" }),
    )
  })

  it("returns the better-auth message as a typed failure", async () => {
    createInvitationMock.mockRejectedValue(
      new APIError("BAD_REQUEST", { message: "User is already invited to this organization" }),
    )
    const result = await inviteVendorMember({ email: "dup@example.com", role: "member" })
    expect(result).toEqual({ ok: false, error: "User is already invited to this organization" })
  })

  it("rejects a role outside the allowed set", async () => {
    const result = await inviteVendorMember({ email: "x@example.com", role: "owner" })
    expect(result.ok).toBe(false)
    expect(createInvitationMock).not.toHaveBeenCalled()
  })
})

describe("resend / cancel", () => {
  it("refuses an invitation that is not in the caller's organization", async () => {
    invitationFindFirstMock.mockResolvedValue(null)
    const resend = await resendVendorInvitation("inv-foreign")
    const cancel = await cancelVendorInvitation("inv-foreign")
    expect(resend.ok).toBe(false)
    expect(cancel.ok).toBe(false)
    expect(invitationFindFirstMock.mock.calls[0][0].where).toEqual({
      id: "inv-foreign",
      organizationId: "org-vendor-1",
      status: "pending",
    })
    expect(createInvitationMock).not.toHaveBeenCalled()
    expect(cancelInvitationMock).not.toHaveBeenCalled()
  })

  it("resends with resend:true and the stored role", async () => {
    invitationFindFirstMock.mockResolvedValue({ id: "inv-1", email: "a@example.com", role: "admin" })
    createInvitationMock.mockResolvedValue({})
    const result = await resendVendorInvitation("inv-1")
    expect(result).toEqual({ ok: true, data: { email: "a@example.com" } })
    expect(createInvitationMock.mock.calls[0][0].body).toEqual({
      email: "a@example.com",
      role: "admin",
      organizationId: "org-vendor-1",
      resend: true,
    })
  })

  it("cancels through better-auth and audits", async () => {
    invitationFindFirstMock.mockResolvedValue({ id: "inv-1", email: "a@example.com", role: "member" })
    cancelInvitationMock.mockResolvedValue({})
    const result = await cancelVendorInvitation("inv-1")
    expect(result.ok).toBe(true)
    expect(cancelInvitationMock.mock.calls[0][0].body).toEqual({ invitationId: "inv-1" })
    expect(logAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "vendor.member_invitation_canceled" }),
    )
  })
})
