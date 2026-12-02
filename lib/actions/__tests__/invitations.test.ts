import { beforeEach, describe, expect, it, vi } from "vitest"
import { APIError } from "better-auth/api"

const { acceptInvitationMock } = vi.hoisted(() => ({ acceptInvitationMock: vi.fn() }))

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock("@/lib/auth-server", () => ({
  auth: { api: { acceptInvitation: acceptInvitationMock } },
  ALREADY_IN_ORGANIZATION_MESSAGE: "You already belong to an organization.",
}))
vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: "u-1" } })),
}))

import { acceptOrganizationInvitation } from "@/lib/actions/invitations"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

describe("acceptOrganizationInvitation", () => {
  it("accepts through better-auth", async () => {
    acceptInvitationMock.mockResolvedValue({})
    await expect(acceptOrganizationInvitation("inv-1")).resolves.toEqual({ ok: true, data: null })
    expect(acceptInvitationMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: { invitationId: "inv-1" } }),
    )
  })

  it("returns the hook's refusal message", async () => {
    acceptInvitationMock.mockRejectedValue(
      new APIError("BAD_REQUEST", { message: "Platform administrator accounts can't join." }),
    )
    await expect(acceptOrganizationInvitation("inv-1")).resolves.toEqual({
      ok: false,
      error: "Platform administrator accounts can't join.",
    })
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
