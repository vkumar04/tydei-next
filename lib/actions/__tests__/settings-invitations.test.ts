import { describe, it, expect, vi, beforeEach } from "vitest"
import { APIError } from "better-auth/api"
import { requireCan } from "@/lib/actions/auth-permissions"
import { AccessDeniedError } from "@/lib/auth/access-error"

const {
  memberFindFirstMock,
  invitationFindFirstMock,
  invitationFindManyMock,
  userFindUniqueMock,
  organizationFindUniqueMock,
  organizationUpdateMock,
  queryRawMock,
  authGetSessionMock,
  authCreateInvitationMock,
  authCancelInvitationMock,
  logAuditMock,
} = vi.hoisted(() => ({
  memberFindFirstMock: vi.fn(),
  invitationFindFirstMock: vi.fn(),
  invitationFindManyMock: vi.fn(),
  userFindUniqueMock: vi.fn(),
  organizationFindUniqueMock: vi.fn(),
  organizationUpdateMock: vi.fn(),
  queryRawMock: vi.fn(),
  authGetSessionMock: vi.fn(),
  authCreateInvitationMock: vi.fn(),
  authCancelInvitationMock: vi.fn(),
  logAuditMock: vi.fn(async () => undefined),
}))

vi.mock("@/lib/audit", () => ({ logAudit: logAuditMock }))

vi.mock("@/lib/db", () => {
  const client = {
    member: { findFirst: memberFindFirstMock },
    invitation: { findFirst: invitationFindFirstMock, findMany: invitationFindManyMock },
    user: { findUnique: userFindUniqueMock },
    organization: { findUnique: organizationFindUniqueMock, update: organizationUpdateMock },
    $queryRaw: queryRawMock,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  }
  return { prisma: client }
})

vi.mock("@/lib/auth-server", () => ({
  auth: {
    api: {
      getSession: authGetSessionMock,
      createInvitation: authCreateInvitationMock,
      cancelInvitation: authCancelInvitationMock,
    },
  },
}))

vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
  unstable_rethrow: (err: unknown) => {
    if (err instanceof Error && err.message.startsWith("REDIRECT:")) throw err
  },
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import {
  getPendingInvitations,
  resendTeamInvitation,
  cancelTeamInvitation,
  getMyNotificationPreferences,
  updateNotificationPreferences,
  updateMyNotificationPreferences,
} from "@/lib/actions/settings"

const PREFS = {
  expiringContracts: false,
  tierThresholds: true,
  rebateDue: true,
  paymentDue: true,
  offContract: false,
  pricingErrors: true,
  compliance: true,
  emailEnabled: false,
  inAppEnabled: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  authGetSessionMock.mockResolvedValue({ user: { id: "u-1" } })
  userFindUniqueMock.mockResolvedValue({ role: "facility", deactivatedAt: null })
})

function callerIn(organizationId: string, role = "owner") {
  memberFindFirstMock.mockResolvedValue({
    role,
    organizationId,
    accessTier: "super",
    organization: { metadata: null, facility: { id: "f-1", status: "active" }, vendor: null },
  })
}

describe("getPendingInvitations", () => {
  it("lists pending invitations of the caller's organization only", async () => {
    callerIn("org-1")
    const expires = new Date(Date.now() + 86_400_000)
    invitationFindManyMock.mockResolvedValue([
      {
        id: "inv-1",
        email: "a@example.com",
        role: "member",
        createdAt: new Date("2026-11-01T00:00:00Z"),
        expiresAt: expires,
      },
    ])
    const rows = await getPendingInvitations("org-1")
    expect(invitationFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: "org-1", status: "pending" } }),
    )
    expect(rows).toEqual([
      expect.objectContaining({ id: "inv-1", role: "member", expired: false }),
    ])
  })

  it("refuses an organization the caller does not belong to", async () => {
    memberFindFirstMock.mockImplementation(async (args: { where: { organizationId?: string } }) =>
      args.where.organizationId === "org-other" ? null : { organizationId: "org-1", role: "owner" },
    )
    await expect(getPendingInvitations("org-other")).rejects.toThrow(/not a member/)
    expect(invitationFindManyMock).not.toHaveBeenCalled()
  })

  it("is Super-only", async () => {
    vi.mocked(requireCan).mockRejectedValueOnce(
      new AccessDeniedError("Managing members requires a Super User"),
    )
    callerIn("org-1")
    await expect(getPendingInvitations("org-1")).rejects.toThrow(/Super User/)
    expect(invitationFindManyMock).not.toHaveBeenCalled()
  })
})

describe("resendTeamInvitation", () => {
  it("scopes the invitation lookup to the caller's organization", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue(null)
    const result = await resendTeamInvitation("inv-foreign")
    expect(result).toEqual({ ok: false, error: "Invitation not found" })
    expect(invitationFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "inv-foreign", organizationId: "org-1", status: "pending" },
      }),
    )
    expect(authCreateInvitationMock).not.toHaveBeenCalled()
  })

  it("resends with the stored email and role", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-1",
      email: "a@example.com",
      role: "admin",
      organizationId: "org-1",
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    authCreateInvitationMock.mockResolvedValue({})
    await expect(resendTeamInvitation("inv-1")).resolves.toEqual({ ok: true, data: null })
    expect(authCancelInvitationMock).not.toHaveBeenCalled()
    expect(authCreateInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          email: "a@example.com",
          role: "admin",
          organizationId: "org-1",
          resend: true,
        },
      }),
    )
  })

  it("sends a fresh invitation before cancelling the expired one", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-old",
      email: "a@example.com",
      role: "member",
      organizationId: "org-1",
      expiresAt: new Date(Date.now() - 86_400_000),
    })
    authCancelInvitationMock.mockResolvedValue({})
    authCreateInvitationMock.mockResolvedValue({})
    await expect(resendTeamInvitation("inv-old")).resolves.toEqual({ ok: true, data: null })
    expect(authCancelInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: { invitationId: "inv-old" } }),
    )
    expect(authCreateInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { email: "a@example.com", role: "member", organizationId: "org-1", resend: false },
      }),
    )
    expect(authCreateInvitationMock.mock.invocationCallOrder[0]).toBeLessThan(
      authCancelInvitationMock.mock.invocationCallOrder[0]!,
    )
    expect(logAuditMock).toHaveBeenCalledWith({
      userId: "u-1",
      action: "invitation.cancelled",
      entityType: "invitation",
      entityId: "inv-old",
      metadata: {
        organizationId: "org-1",
        role: "member",
        accessTier: "user",
        reason: "expired_resent",
      },
    })
  })

  it("leaves the expired invitation alone when the new one cannot be created", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-old",
      email: "a@example.com",
      role: "member",
      organizationId: "org-1",
      expiresAt: new Date(Date.now() - 86_400_000),
    })
    authCreateInvitationMock.mockRejectedValue(
      new APIError("FORBIDDEN", { message: "Invitation limit reached" }),
    )
    await expect(resendTeamInvitation("inv-old")).resolves.toEqual({
      ok: false,
      error: "Invitation limit reached",
    })
    expect(authCancelInvitationMock).not.toHaveBeenCalled()
  })

  it("keeps the new invitation and reports success when cancelling the expired one fails", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-old",
      email: "a@example.com",
      role: "member",
      organizationId: "org-1",
      expiresAt: new Date(Date.now() - 86_400_000),
    })
    authCreateInvitationMock.mockResolvedValue({})
    authCancelInvitationMock.mockRejectedValue(
      new APIError("BAD_REQUEST", { message: "Invitation not found" }),
    )
    await expect(resendTeamInvitation("inv-old")).resolves.toEqual({ ok: true, data: null })
    expect(logAuditMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "invitation.cancelled" }),
    )
    expect(console.error).toHaveBeenCalledWith(
      "[resendTeamInvitation] new invitation sent; the expired one was not cancelled",
      expect.objectContaining({ invitationId: "inv-old" }),
    )
  })

  it("refuses a plain member", async () => {
    callerIn("org-1", "member")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-1",
      email: "a@example.com",
      role: "member",
      organizationId: "org-1",
    })
    const result = await resendTeamInvitation("inv-1")
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/admin or owner/) })
    expect(authCreateInvitationMock).not.toHaveBeenCalled()
  })
})

describe("cancelTeamInvitation", () => {
  it("cancels an invitation in the caller's organization", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-1",
      email: "a@example.com",
      role: "member",
      organizationId: "org-1",
    })
    authCancelInvitationMock.mockResolvedValue({})
    await expect(cancelTeamInvitation("inv-1")).resolves.toEqual({ ok: true, data: null })
    expect(authCancelInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: { invitationId: "inv-1" } }),
    )
  })

  it("audits the cancellation with the invitation's organization and no email", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-1",
      email: "a@example.com",
      role: "admin",
      accessTier: "super",
      organizationId: "org-1",
    })
    authCancelInvitationMock.mockResolvedValue({})
    await expect(cancelTeamInvitation("inv-1")).resolves.toEqual({ ok: true, data: null })
    expect(logAuditMock).toHaveBeenCalledTimes(1)
    expect(logAuditMock).toHaveBeenCalledWith({
      userId: "u-1",
      action: "invitation.cancelled",
      entityType: "invitation",
      entityId: "inv-1",
      metadata: {
        organizationId: "org-1",
        role: "admin",
        accessTier: "super",
        reason: "cancelled",
      },
    })
    expect(JSON.stringify(logAuditMock.mock.calls)).not.toContain("a@example.com")
  })

  it("never cancels another organization's invitation", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue(null)
    await expect(cancelTeamInvitation("inv-foreign")).resolves.toEqual({
      ok: false,
      error: "Invitation not found",
    })
    expect(authCancelInvitationMock).not.toHaveBeenCalled()
    expect(logAuditMock).not.toHaveBeenCalled()
  })

  it("returns a better-auth refusal as a typed error", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-1",
      email: "a@example.com",
      role: "member",
      organizationId: "org-1",
    })
    authCancelInvitationMock.mockRejectedValue(
      new APIError("FORBIDDEN", { message: "You are not allowed to cancel this invitation" }),
    )
    await expect(cancelTeamInvitation("inv-1")).resolves.toEqual({
      ok: false,
      error: "You are not allowed to cancel this invitation",
    })
    expect(logAuditMock).not.toHaveBeenCalled()
  })

  it("writes no audit row when the cancel throws an unexpected error", async () => {
    callerIn("org-1")
    invitationFindFirstMock.mockResolvedValue({
      id: "inv-1",
      email: "a@example.com",
      role: "member",
      organizationId: "org-1",
    })
    authCancelInvitationMock.mockRejectedValue(new Error("connection reset"))
    const result = await cancelTeamInvitation("inv-1")
    expect(result).toMatchObject({ ok: false, error: "Could not cancel the invitation. Try again." })
    expect(logAuditMock).not.toHaveBeenCalled()
  })
})

describe("personal notification preferences", () => {
  it("reads the caller's own preferences over the organization defaults", async () => {
    memberFindFirstMock.mockResolvedValue({
      organizationId: "org-1",
      organization: {
        metadata: JSON.stringify({
          notificationPrefs: { rebateDue: false },
          userNotificationPrefs: { "u-1": { offContract: false }, "u-2": { compliance: false } },
        }),
      },
    })
    const prefs = await getMyNotificationPreferences()
    expect(prefs.rebateDue).toBe(false)
    expect(prefs.offContract).toBe(false)
    expect(prefs.compliance).toBe(true)
  })

  it("writes only the caller's entry in the session organization, under a row lock", async () => {
    memberFindFirstMock.mockResolvedValue({ organizationId: "org-1", organization: { metadata: null } })
    organizationFindUniqueMock.mockResolvedValue({
      metadata: JSON.stringify({
        keep: "me",
        notificationPrefs: { rebateDue: false },
        userNotificationPrefs: { "u-2": { compliance: false } },
      }),
    })
    organizationUpdateMock.mockResolvedValue({})
    await expect(updateMyNotificationPreferences(PREFS)).resolves.toEqual({ ok: true, data: null })
    expect(queryRawMock).toHaveBeenCalledOnce()
    const call = organizationUpdateMock.mock.calls[0][0]
    expect(call.where).toEqual({ id: "org-1" })
    const written = JSON.parse(call.data.metadata)
    expect(written.keep).toBe("me")
    expect(written.notificationPrefs).toEqual({ rebateDue: false })
    expect(written.userNotificationPrefs).toEqual({ "u-1": PREFS, "u-2": { compliance: false } })
  })

  it("org preferences merge into the freshly locked metadata instead of overwriting it", async () => {
    memberFindFirstMock.mockResolvedValue({
      organizationId: "org-1",
      organization: { metadata: JSON.stringify({ stale: true }) },
    })
    organizationFindUniqueMock.mockResolvedValue({
      metadata: JSON.stringify({
        keep: "me",
        userNotificationPrefs: { "u-2": { compliance: false } },
      }),
    })
    organizationUpdateMock.mockResolvedValue({})
    await updateNotificationPreferences("ignored", PREFS)
    expect(queryRawMock).toHaveBeenCalledOnce()
    const written = JSON.parse(organizationUpdateMock.mock.calls[0][0].data.metadata)
    expect(written.stale).toBeUndefined()
    expect(written.keep).toBe("me")
    expect(written.userNotificationPrefs).toEqual({ "u-2": { compliance: false } })
    expect(written.notificationPrefs).toEqual(PREFS)
  })

  it("rejects a malformed payload with a typed error and no write", async () => {
    const result = await updateMyNotificationPreferences({ emailEnabled: "yes" } as never)
    expect(result.ok).toBe(false)
    expect(organizationUpdateMock).not.toHaveBeenCalled()
  })
})
