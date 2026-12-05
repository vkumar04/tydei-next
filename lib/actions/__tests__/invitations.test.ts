import { beforeEach, describe, expect, it, vi } from "vitest"
import { APIError } from "better-auth/api"

const {
  acceptInvitationMock,
  getInvitationMock,
  finalizeMock,
  undoMock,
  memberFindFirstMock,
  invitationFindFirstMock,
} = vi.hoisted(() => ({
  acceptInvitationMock: vi.fn(),
  getInvitationMock: vi.fn(),
  finalizeMock: vi.fn(),
  undoMock: vi.fn(),
  memberFindFirstMock: vi.fn(),
  invitationFindFirstMock: vi.fn(),
}))

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock("@/lib/auth-server", () => ({
  auth: { api: { acceptInvitation: acceptInvitationMock, getInvitation: getInvitationMock } },
  ALREADY_IN_ORGANIZATION_MESSAGE: "You already belong to an organization.",
  finalizeAcceptedMembership: finalizeMock,
  undoAcceptedMembership: undoMock,
}))
vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: "u-1", email: "rep@acme.com" } })),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    member: { findFirst: memberFindFirstMock },
    invitation: { findFirst: invitationFindFirstMock },
  },
}))

import { acceptOrganizationInvitation } from "@/lib/actions/invitations"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  memberFindFirstMock.mockResolvedValue(null)
  invitationFindFirstMock.mockResolvedValue(null)
  finalizeMock.mockResolvedValue(undefined)
  undoMock.mockResolvedValue(undefined)
  acceptInvitationMock.mockResolvedValue({
    invitation: { id: "inv-1" },
    member: { organizationId: "org-v" },
  })
  getInvitationMock.mockRejectedValue(new APIError("BAD_REQUEST", { message: "not found" }))
})

describe("acceptOrganizationInvitation", () => {
  it("accepts through better-auth and then finalizes role and tier from that invitation", async () => {
    await expect(acceptOrganizationInvitation("inv-1")).resolves.toEqual({ ok: true, data: null })
    expect(acceptInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: { invitationId: "inv-1" } }),
    )
    expect(finalizeMock).toHaveBeenCalledWith({
      userId: "u-1",
      organizationId: "org-v",
      resetAccessTier: true,
      invitationId: "inv-1",
    })
    expect(undoMock).not.toHaveBeenCalled()
  })

  it("undoes the membership and reopens the invitation when finalizing fails", async () => {
    finalizeMock.mockRejectedValue(new Error("db down"))
    const result = await acceptOrganizationInvitation("inv-1")
    expect(result.ok).toBe(false)
    expect(undoMock).toHaveBeenCalledWith({
      userId: "u-1",
      organizationId: "org-v",
      invitationId: "inv-1",
    })
  })

  it("finishes a half-applied accept for the user's own org without resetting the tier", async () => {
    memberFindFirstMock.mockResolvedValue({ organizationId: "org-v" })
    invitationFindFirstMock.mockResolvedValue({ id: "inv-1" })
    await expect(acceptOrganizationInvitation("inv-1")).resolves.toEqual({ ok: true, data: null })
    expect(acceptInvitationMock).not.toHaveBeenCalled()
    expect(finalizeMock).toHaveBeenCalledWith({
      userId: "u-1",
      organizationId: "org-v",
      resetAccessTier: false,
    })
  })

  it("does not report success for an existing member whose invitation can't be read", async () => {
    memberFindFirstMock.mockResolvedValue({ organizationId: "org-other" })
    await expect(acceptOrganizationInvitation("inv-expired")).resolves.toEqual({
      ok: false,
      error: "This invitation is no longer valid. Ask whoever invited you to send a new one.",
    })
    expect(invitationFindFirstMock.mock.calls[0][0].where).toMatchObject({
      id: "inv-expired",
      organizationId: "org-other",
    })
    expect(finalizeMock).not.toHaveBeenCalled()
  })

  it("returns a result, not a thrown validation error, for a malformed invitation id", async () => {
    await expect(acceptOrganizationInvitation("   ")).resolves.toEqual({
      ok: false,
      error: "This invitation is no longer valid. Ask whoever invited you to send a new one.",
    })
  })

  it("refuses a pending invitation to a different org for a user who already has one", async () => {
    memberFindFirstMock.mockResolvedValue({ organizationId: "org-other" })
    getInvitationMock.mockResolvedValue({ organizationId: "org-v" })
    await expect(acceptOrganizationInvitation("inv-1")).resolves.toEqual({
      ok: false,
      error: "You already belong to an organization.",
    })
    expect(acceptInvitationMock).not.toHaveBeenCalled()
    expect(finalizeMock).not.toHaveBeenCalled()
  })

  it("returns the hook's refusal message", async () => {
    acceptInvitationMock.mockRejectedValue(
      new APIError("BAD_REQUEST", { message: "Platform administrator accounts can't join." }),
    )
    await expect(acceptOrganizationInvitation("inv-1")).resolves.toEqual({
      ok: false,
      error: "Platform administrator accounts can't join.",
    })
    expect(finalizeMock).not.toHaveBeenCalled()
  })

  it("maps a concurrent-accept member unique violation to the friendly message", async () => {
    acceptInvitationMock.mockRejectedValue({
      code: "P2002",
      meta: {
        driverAdapterError: { cause: { constraint: { index: "member_userId_key" } } },
        modelName: "Member",
      },
    })
    await expect(acceptOrganizationInvitation("inv-1")).resolves.toEqual({
      ok: false,
      error: "You already belong to an organization.",
    })
  })

  it("never leaks an unexpected error", async () => {
    acceptInvitationMock.mockRejectedValue(new Error("socket hang up"))
    const result = await acceptOrganizationInvitation("inv-1")
    expect(result.ok).toBe(false)
    expect(result.ok ? "" : result.error).toMatch(/failed unexpectedly/)
  })
})
