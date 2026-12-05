import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  memberFindManyMock,
  memberFindFirstMock,
  memberUpdateMock,
  memberCountMock,
  userFindUniqueMock,
  userFindFirstMock,
  organizationFindUniqueMock,
  userUpdateMock,
  invitationFindManyMock,
  memberUpdateManyMock,
  memberDeleteManyMock,
  invitationUpdateManyMock,
  facilityAssignmentDeleteManyMock,
  divisionMemberDeleteManyMock,
  invitationFindFirstMock,
} = vi.hoisted(() => ({
  invitationFindFirstMock: vi.fn(),
  memberUpdateManyMock: vi.fn(),
  memberDeleteManyMock: vi.fn(),
  invitationUpdateManyMock: vi.fn(),
  facilityAssignmentDeleteManyMock: vi.fn(),
  divisionMemberDeleteManyMock: vi.fn(),
  userUpdateMock: vi.fn(),
  invitationFindManyMock: vi.fn(),
  memberCountMock: vi.fn(),
  userFindFirstMock: vi.fn(),
  organizationFindUniqueMock: vi.fn(),
  memberFindManyMock: vi.fn(),
  memberFindFirstMock: vi.fn(),
  memberUpdateMock: vi.fn(),
  userFindUniqueMock: vi.fn(),
}))

vi.mock("@/lib/db", () => {
  const client = {
    member: {
      findMany: memberFindManyMock,
      findFirst: memberFindFirstMock,
      update: memberUpdateMock,
      updateMany: memberUpdateManyMock,
      deleteMany: memberDeleteManyMock,
      count: memberCountMock,
    },
    user: {
      findUnique: userFindUniqueMock,
      findFirst: userFindFirstMock,
      update: userUpdateMock,
    },
    organization: { findUnique: organizationFindUniqueMock },
    invitation: {
      findMany: invitationFindManyMock,
      findFirst: invitationFindFirstMock,
      updateMany: invitationUpdateManyMock,
    },
    facilityAssignment: { deleteMany: facilityAssignmentDeleteManyMock },
    divisionMember: { deleteMany: divisionMemberDeleteManyMock },
    $transaction: (arg: unknown): Promise<unknown> =>
      typeof arg === "function"
        ? (arg as (tx: unknown) => Promise<unknown>)(client)
        : Promise.all(arg as Promise<unknown>[]),
  }
  return { prisma: client }
})

import {
  _hookBeforeCreateInvitation,
  _hookBeforeAcceptInvitation,
  _hookBeforeUpdateMemberRole,
  _hookBeforeRemoveMember,
  _hookAfterRemoveMember,
  _hookAssertActorCan,
  _hookAfterAcceptInvitation,
  _hookAssertCanAcceptInvitation,
  _hookAssertInviteeAvailable,
  ALREADY_IN_ORGANIZATION_MESSAGE,
  INVITEE_UNAVAILABLE_MESSAGE,
  _hookRoleForNewUser,
  _hookAfterUserCreate,
  finalizeAcceptedMembership,
  undoAcceptedMembership,
  ORG_HTTP_DISABLED_PATHS,
} from "@/lib/auth-server"

beforeEach(() => {
  vi.clearAllMocks()
})

describe("organizationHooks — invitation role enum", () => {
  it("beforeCreateInvitation rejects role 'owner'", async () => {
    await expect(_hookBeforeCreateInvitation("owner")).rejects.toThrow(
      /Invalid role/,
    )
  })

  it("beforeCreateInvitation rejects an arbitrary string", async () => {
    await expect(_hookBeforeCreateInvitation("super-admin")).rejects.toThrow(
      /Invalid role/,
    )
  })

  it("beforeCreateInvitation accepts admin / member", async () => {
    await expect(_hookBeforeCreateInvitation("admin")).resolves.toBeUndefined()
    await expect(_hookBeforeCreateInvitation("member")).resolves.toBeUndefined()
  })

  it("beforeCreateInvitation validates the BASE role for vendor sub-role concatenation", async () => {
    await expect(
      _hookBeforeCreateInvitation("admin:salesEng"),
    ).resolves.toBeUndefined()
    await expect(
      _hookBeforeCreateInvitation("owner:owner"),
    ).rejects.toThrow(/Invalid role/)
  })

  it("beforeAcceptInvitation re-validates (closes window between create + accept)", async () => {
    await expect(_hookBeforeAcceptInvitation("owner")).rejects.toThrow(
      /Invalid role/,
    )
    await expect(_hookBeforeAcceptInvitation("admin")).resolves.toBeUndefined()
    await expect(_hookBeforeAcceptInvitation(null)).resolves.toBeUndefined()
    await expect(_hookBeforeAcceptInvitation(undefined)).resolves.toBeUndefined()
  })
})

describe("organizationHooks — updateMemberRole", () => {
  it("rejects newRole 'owner' (admin self-promotion vector)", async () => {
    await expect(_hookBeforeUpdateMemberRole("owner")).rejects.toThrow(
      /Invalid role/,
    )
  })

  it("rejects an arbitrary string newRole", async () => {
    await expect(_hookBeforeUpdateMemberRole("super-admin")).rejects.toThrow(
      /Invalid role/,
    )
  })

  it("accepts admin / member", async () => {
    await expect(_hookBeforeUpdateMemberRole("admin")).resolves.toBeUndefined()
    await expect(_hookBeforeUpdateMemberRole("member")).resolves.toBeUndefined()
  })
})

describe("organizationHooks — removeMember last-admin protection", () => {
  it("rejects when removing the last admin of the org", async () => {
    memberFindManyMock.mockResolvedValue([{ role: "admin" }, { role: "member" }])
    await expect(
      _hookBeforeRemoveMember({
        memberRole: "admin",
        memberId: "m-1",
        organizationId: "org-1",
      }),
    ).rejects.toThrow(/Cannot remove the last admin/)
  })

  it("rejects when removing the last owner of the org", async () => {
    memberFindManyMock.mockResolvedValue([{ role: "owner" }, { role: "member" }])
    await expect(
      _hookBeforeRemoveMember({
        memberRole: "owner",
        memberId: "m-1",
        organizationId: "org-1",
      }),
    ).rejects.toThrow(/Cannot remove the last admin/)
  })

  it("permits removing an admin when more than one remains", async () => {
    memberFindManyMock.mockResolvedValue([
      { role: "owner" },
      { role: "admin" },
      { role: "admin:salesEng" },
    ])
    await expect(
      _hookBeforeRemoveMember({
        memberRole: "admin",
        memberId: "m-1",
        organizationId: "org-1",
      }),
    ).resolves.toBeUndefined()
  })

  it("skips the count probe for non-admin members (perf + correctness)", async () => {
    await expect(
      _hookBeforeRemoveMember({
        memberRole: "member",
        memberId: "m-1",
        organizationId: "org-1",
      }),
    ).resolves.toBeUndefined()
    expect(memberFindManyMock).not.toHaveBeenCalled()
  })

  it("counts vendor sub-roled admins by BASE segment (2026-06-09)", async () => {
    memberFindManyMock.mockResolvedValue([
      { role: "admin:owner" },
      { role: "admin:salesEng" },
    ])
    await expect(
      _hookBeforeRemoveMember({
        memberRole: "admin:owner",
        memberId: "m-1",
        organizationId: "org-v",
      }),
    ).resolves.toBeUndefined()

    memberFindManyMock.mockResolvedValue([
      { role: "admin:owner" },
      { role: "member:sales" },
    ])
    await expect(
      _hookBeforeRemoveMember({
        memberRole: "admin:owner",
        memberId: "m-1",
        organizationId: "org-v",
      }),
    ).rejects.toThrow(/Cannot remove the last admin/)
  })
})

describe("organizationHooks — actor access tier", () => {
  const args = { userId: "u-1", organizationId: "org-1", permission: "members.manage" as const }

  it("allows a Super member of the target org", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberFindFirstMock.mockResolvedValue({ accessTier: "super" })
    await expect(_hookAssertActorCan(args)).resolves.toBeUndefined()
    expect(memberFindFirstMock).toHaveBeenCalledWith({
      where: { userId: "u-1", organizationId: "org-1" },
      select: { accessTier: true },
    })
  })

  it("rejects an Advanced or read-only member even when their org role is admin", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    for (const accessTier of ["advanced", "user"]) {
      memberFindFirstMock.mockResolvedValue({ accessTier })
      await expect(_hookAssertActorCan(args)).rejects.toThrow(/permission/)
    }
  })

  it("rejects a caller with no membership in the target org", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberFindFirstMock.mockResolvedValue(null)
    await expect(_hookAssertActorCan(args)).rejects.toThrow(/permission/)
  })

  it("allows a platform admin", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "admin" })
    memberFindFirstMock.mockResolvedValue(null)
    await expect(_hookAssertActorCan(args)).resolves.toBeUndefined()
  })
})

describe("organizationHooks — after accept", () => {
  it("sets the user's role to the org portal and the new member's tier to user", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    organizationFindUniqueMock.mockResolvedValue({ facility: null, vendor: { id: "v-1" } })
    await _hookAfterAcceptInvitation({ userId: "u-1", organizationId: "org-v" })
    expect(userUpdateMock).toHaveBeenCalledWith({
      where: { id: "u-1" },
      data: { role: "vendor" },
    })
    expect(memberUpdateManyMock).toHaveBeenCalledWith({
      where: { userId: "u-1", organizationId: "org-v" },
      data: { accessTier: "user" },
    })
  })

  it("gives the new member the access tier stored on the invitation it accepted", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    organizationFindUniqueMock.mockResolvedValue({ facility: { id: "f-1" }, vendor: null })
    invitationFindFirstMock.mockResolvedValue({ accessTier: "advanced" })
    await _hookAfterAcceptInvitation({ userId: "u-1", organizationId: "org-f", invitationId: "inv-1" })
    expect(invitationFindFirstMock).toHaveBeenCalledWith({
      where: { id: "inv-1", organizationId: "org-f" },
      select: { accessTier: true },
    })
    expect(memberUpdateManyMock).toHaveBeenCalledWith({
      where: { userId: "u-1", organizationId: "org-f" },
      data: { accessTier: "advanced" },
    })
  })

  it("a read-only invitation, or one with no stored tier, makes the member read-only", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    organizationFindUniqueMock.mockResolvedValue({ facility: { id: "f-1" }, vendor: null })
    for (const stored of [{ accessTier: "user" }, { accessTier: null }, null]) {
      memberUpdateManyMock.mockClear()
      invitationFindFirstMock.mockResolvedValue(stored)
      await finalizeAcceptedMembership({
        userId: "u-1",
        organizationId: "org-f",
        resetAccessTier: true,
        invitationId: "inv-1",
      })
      expect(memberUpdateManyMock).toHaveBeenCalledWith({
        where: { userId: "u-1", organizationId: "org-f" },
        data: { accessTier: "user" },
      })
    }
  })

  it("never throws, so better-auth's accept is not failed by a fix-up error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    userFindUniqueMock.mockRejectedValue(new Error("db down"))
    organizationFindUniqueMock.mockResolvedValue({ facility: { id: "f-1" }, vendor: null })
    await expect(
      _hookAfterAcceptInvitation({ userId: "u-1", organizationId: "org-f" }),
    ).resolves.toBeUndefined()
  })

  it("finalize is idempotent and never touches a platform admin or the tier when not asked", async () => {
    organizationFindUniqueMock.mockResolvedValue({ facility: null, vendor: { id: "v-1" } })
    userFindUniqueMock.mockResolvedValue({ role: "vendor" })
    await finalizeAcceptedMembership({ userId: "u-1", organizationId: "org-v", resetAccessTier: false })
    userFindUniqueMock.mockResolvedValue({ role: "admin" })
    await finalizeAcceptedMembership({ userId: "u-1", organizationId: "org-v", resetAccessTier: false })
    expect(userUpdateMock).not.toHaveBeenCalled()
    expect(memberUpdateManyMock).not.toHaveBeenCalled()
  })
})

describe("undoAcceptedMembership", () => {
  it("removes the half-applied membership and reopens only that accepted invitation", async () => {
    await undoAcceptedMembership({ userId: "u-1", organizationId: "org-v", invitationId: "inv-1" })
    expect(memberDeleteManyMock).toHaveBeenCalledWith({
      where: { userId: "u-1", organizationId: "org-v" },
    })
    expect(invitationUpdateManyMock).toHaveBeenCalledWith({
      where: { id: "inv-1", organizationId: "org-v", status: "accepted" },
      data: { status: "pending" },
    })
  })
})

describe("organizationHooks — accept clears stale tenant grants", () => {
  it("deletes the user's facility assignments and division memberships before the new membership", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberCountMock.mockResolvedValue(0)
    organizationFindUniqueMock.mockResolvedValue({ facility: { id: "f-b" }, vendor: null })
    await _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-b" })
    expect(facilityAssignmentDeleteManyMock).toHaveBeenCalledWith({ where: { userId: "u-1" } })
    expect(divisionMemberDeleteManyMock).toHaveBeenCalledWith({ where: { userId: "u-1" } })
  })

  it("does not clear grants when the accept is refused", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberCountMock.mockResolvedValue(1)
    organizationFindUniqueMock.mockResolvedValue({ facility: { id: "f-b" }, vendor: null })
    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-b" }),
    ).rejects.toThrow(ALREADY_IN_ORGANIZATION_MESSAGE)
    expect(facilityAssignmentDeleteManyMock).not.toHaveBeenCalled()
  })
})

describe("org plugin HTTP surface", () => {
  it("disables every member-management and org-mutation endpoint", () => {
    for (const path of [
      "/organization/create",
      "/organization/update",
      "/organization/delete",
      "/organization/invite-member",
      "/organization/remove-member",
      "/organization/update-member-role",
      "/organization/set-active",
      "/organization/list-members",
    ]) {
      expect(ORG_HTTP_DISABLED_PATHS).toContain(path)
    }
  })

  it("keeps the invitation accept / reject / lookup endpoints the UI calls", () => {
    for (const path of [
      "/organization/accept-invitation",
      "/organization/reject-invitation",
      "/organization/get-invitation",
    ]) {
      expect(ORG_HTTP_DISABLED_PATHS).not.toContain(path)
    }
  })
})

describe("organizationHooks — one organization per user on accept", () => {
  const facilityOrg = { facility: { id: "f-1" }, vendor: null }
  const vendorOrg = { facility: null, vendor: { id: "v-1" } }

  it("rejects a user who already belongs to an organization", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberCountMock.mockResolvedValue(1)
    organizationFindUniqueMock.mockResolvedValue(facilityOrg)

    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-2" }),
    ).rejects.toThrow(ALREADY_IN_ORGANIZATION_MESSAGE)
    expect(memberCountMock).toHaveBeenCalledWith({ where: { userId: "u-1" } })
  })

  it("rejects a platform admin", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "admin" })
    memberCountMock.mockResolvedValue(0)
    organizationFindUniqueMock.mockResolvedValue(facilityOrg)
    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-2" }),
    ).rejects.toThrow(/Platform administrator/)
  })

  it("rejects an organization with no facility or vendor", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberCountMock.mockResolvedValue(0)
    organizationFindUniqueMock.mockResolvedValue({ facility: null, vendor: null })
    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-2" }),
    ).rejects.toThrow(/isn't set up yet/)
  })

  it("lets a zero-membership user accept either portal regardless of current role", async () => {
    memberCountMock.mockResolvedValue(0)
    for (const [role, org] of [
      ["facility", vendorOrg],
      ["vendor", facilityOrg],
      ["facility", facilityOrg],
      ["vendor", vendorOrg],
    ] as const) {
      userFindUniqueMock.mockResolvedValue({ role })
      organizationFindUniqueMock.mockResolvedValue(org)
      await expect(
        _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-1" }),
      ).resolves.toBeUndefined()
    }
  })
})

describe("organizationHooks — invitee availability on create", () => {
  it("allows an email with no account yet", async () => {
    userFindFirstMock.mockResolvedValue(null)
    await expect(
      _hookAssertInviteeAvailable({ email: "new@example.com", organizationId: "org-1" }),
    ).resolves.toBeUndefined()
    expect(userFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: { equals: "new@example.com", mode: "insensitive" } },
      }),
    )
  })

  it("escapes LIKE wildcards in the invitee email lookup", async () => {
    userFindFirstMock.mockResolvedValue(null)
    await _hookAssertInviteeAvailable({ email: " a_b%@example.com ", organizationId: "org-1" })
    expect(userFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: { equals: "a\\_b\\%@example.com", mode: "insensitive" } },
      }),
    )
  })

  it("refuses an email that already belongs to an organization with a generic message", async () => {
    userFindFirstMock.mockResolvedValue({
      id: "u-9",
      role: "facility",
      members: [{ organizationId: "org-other" }],
    })
    await expect(
      _hookAssertInviteeAvailable({ email: "taken@example.com", organizationId: "org-1" }),
    ).rejects.toThrow(INVITEE_UNAVAILABLE_MESSAGE)
  })

  it("refuses a platform admin with the same generic message", async () => {
    userFindFirstMock.mockResolvedValue({ id: "u-9", role: "admin", members: [] })
    await expect(
      _hookAssertInviteeAvailable({ email: "ops@example.com", organizationId: "org-1" }),
    ).rejects.toThrow(INVITEE_UNAVAILABLE_MESSAGE)
  })

  it("allows a zero-membership account whatever its current role", async () => {
    for (const role of ["facility", "vendor"]) {
      userFindFirstMock.mockResolvedValue({ id: "u-9", role, members: [] })
      await expect(
        _hookAssertInviteeAvailable({ email: "rep@example.com", organizationId: "org-1" }),
      ).resolves.toBeUndefined()
    }
  })

  it("never reveals membership or portal in the message", () => {
    expect(INVITEE_UNAVAILABLE_MESSAGE).not.toMatch(/organization|vendor|facility/i)
  })
})

describe("sign-up role from pending invitations", () => {
  const vendorInvite = { organization: { facility: null, vendor: { id: "v-1" } } }
  const facilityInvite = { organization: { facility: { id: "f-1" }, vendor: null } }

  it("looks up pending, unexpired invitations by escaped case-insensitive email", async () => {
    invitationFindManyMock.mockResolvedValue([])
    await expect(_hookRoleForNewUser(" Rep_1@Example.com ")).resolves.toBeNull()
    const where = invitationFindManyMock.mock.calls[0]?.[0]?.where
    expect(where.email).toEqual({ equals: "Rep\\_1@Example.com", mode: "insensitive" })
    expect(where.status).toBe("pending")
    expect(where.expiresAt.gt).toBeInstanceOf(Date)
  })

  it("returns the single portal of the pending invitations", async () => {
    invitationFindManyMock.mockResolvedValue([vendorInvite, vendorInvite])
    await expect(_hookRoleForNewUser("rep@example.com")).resolves.toBe("vendor")
  })

  it("keeps the default when invitations disagree on portal", async () => {
    invitationFindManyMock.mockResolvedValue([vendorInvite, facilityInvite])
    await expect(_hookRoleForNewUser("rep@example.com")).resolves.toBeNull()
  })

  it("sets a vendor role on the new user and leaves others at the default", async () => {
    invitationFindManyMock.mockResolvedValue([vendorInvite])
    await _hookAfterUserCreate({ id: "u-new", email: "rep@example.com" })
    expect(userUpdateMock).toHaveBeenCalledWith({ where: { id: "u-new" }, data: { role: "vendor" } })

    userUpdateMock.mockClear()
    invitationFindManyMock.mockResolvedValue([])
    await _hookAfterUserCreate({ id: "u-2", email: "nobody@example.com" })
    expect(userUpdateMock).not.toHaveBeenCalled()
  })
})

describe("vendor invite for a brand-new email, end to end through the hooks", () => {
  it("sign-up (facility default) then accept a vendor invite yields role vendor and a membership", async () => {
    const vendorOrg = { facility: null, vendor: { id: "v-1" } }
    const db = {
      user: { id: "u-new", email: "rep@acme.com", role: "facility" as string },
      members: [] as { id: string; userId: string; organizationId: string; accessTier: string }[],
    }
    invitationFindManyMock.mockResolvedValue([])
    userFindUniqueMock.mockImplementation(async () => ({ role: db.user.role }))
    memberCountMock.mockImplementation(async () => db.members.length)
    organizationFindUniqueMock.mockResolvedValue(vendorOrg)
    memberUpdateManyMock.mockImplementation(
      async ({ where, data }: { where: { userId: string }; data: { accessTier: string } }) => {
        for (const m of db.members) if (m.userId === where.userId) Object.assign(m, data)
        return { count: 1 }
      },
    )
    userUpdateMock.mockImplementation(async ({ data }: { data: { role: string } }) =>
      Object.assign(db.user, data),
    )

    await _hookAfterUserCreate(db.user)
    expect(db.user.role).toBe("facility")

    await _hookBeforeAcceptInvitation("member:salesRep")
    await _hookAssertCanAcceptInvitation({ userId: db.user.id, organizationId: "org-v" })
    db.members.push({ id: "m-1", userId: db.user.id, organizationId: "org-v", accessTier: "super" })
    await _hookAfterAcceptInvitation({ userId: db.user.id, organizationId: "org-v" })

    expect(db.user.role).toBe("vendor")
    expect(db.members).toEqual([
      { id: "m-1", userId: "u-new", organizationId: "org-v", accessTier: "user" },
    ])

    await expect(
      _hookAssertCanAcceptInvitation({ userId: db.user.id, organizationId: "org-other" }),
    ).rejects.toThrow(ALREADY_IN_ORGANIZATION_MESSAGE)
  })
})

describe("organizationHooks — afterRemoveMember clears tenant grants", () => {
  it("clears facility assignments and division memberships once the user has no membership left", async () => {
    memberCountMock.mockResolvedValue(0)
    await _hookAfterRemoveMember("u-9")
    expect(facilityAssignmentDeleteManyMock).toHaveBeenCalledWith({ where: { userId: "u-9" } })
    expect(divisionMemberDeleteManyMock).toHaveBeenCalledWith({ where: { userId: "u-9" } })
  })

  it("leaves grants alone if the user still has a membership", async () => {
    memberCountMock.mockResolvedValue(1)
    await _hookAfterRemoveMember("u-9")
    expect(facilityAssignmentDeleteManyMock).not.toHaveBeenCalled()
  })
})
