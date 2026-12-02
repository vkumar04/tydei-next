import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  memberFindManyMock,
  memberFindFirstMock,
  memberUpdateMock,
  memberCountMock,
  userFindUniqueMock,
  userFindFirstMock,
  organizationFindUniqueMock,
} = vi.hoisted(() => ({
  memberCountMock: vi.fn(),
  userFindFirstMock: vi.fn(),
  organizationFindUniqueMock: vi.fn(),
  memberFindManyMock: vi.fn(),
  memberFindFirstMock: vi.fn(),
  memberUpdateMock: vi.fn(),
  userFindUniqueMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    member: {
      findMany: memberFindManyMock,
      findFirst: memberFindFirstMock,
      update: memberUpdateMock,
      count: memberCountMock,
    },
    user: { findUnique: userFindUniqueMock, findFirst: userFindFirstMock },
    organization: { findUnique: organizationFindUniqueMock },
  },
}))

import {
  _hookBeforeCreateInvitation,
  _hookBeforeAcceptInvitation,
  _hookBeforeUpdateMemberRole,
  _hookBeforeRemoveMember,
  _hookAssertActorCan,
  _hookAfterAcceptInvitation,
  _hookAssertCanAcceptInvitation,
  _hookAssertInviteeAvailable,
  ALREADY_IN_ORGANIZATION_MESSAGE,
  INVITEE_IN_OTHER_ORGANIZATION_MESSAGE,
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

describe("organizationHooks — accepted invitations start read-only", () => {
  it("sets the new member's access tier to user", async () => {
    memberUpdateMock.mockResolvedValue({})
    await _hookAfterAcceptInvitation("m-new")
    expect(memberUpdateMock).toHaveBeenCalledWith({
      where: { id: "m-new" },
      data: { accessTier: "user" },
    })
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

  it("rejects a vendor user accepting a facility organization invitation", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "vendor" })
    memberCountMock.mockResolvedValue(0)
    organizationFindUniqueMock.mockResolvedValue(facilityOrg)

    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-2" }),
    ).rejects.toThrow(/facility organization, but your account is a vendor account/)
  })

  it("rejects a facility user accepting a vendor organization invitation", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberCountMock.mockResolvedValue(0)
    organizationFindUniqueMock.mockResolvedValue(vendorOrg)

    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-2" }),
    ).rejects.toThrow(/vendor organization, but your account is a facility account/)
  })

  it("rejects a platform admin and an organization with no tenant", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "admin" })
    memberCountMock.mockResolvedValue(0)
    organizationFindUniqueMock.mockResolvedValue(facilityOrg)
    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-2" }),
    ).rejects.toThrow(/admin account/)

    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    organizationFindUniqueMock.mockResolvedValue({ facility: null, vendor: null })
    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-2" }),
    ).rejects.toThrow(/isn't set up yet/)
  })

  it("allows a user with no membership whose role matches the organization portal", async () => {
    userFindUniqueMock.mockResolvedValue({ role: "facility" })
    memberCountMock.mockResolvedValue(0)
    organizationFindUniqueMock.mockResolvedValue(facilityOrg)
    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-1" }),
    ).resolves.toBeUndefined()

    userFindUniqueMock.mockResolvedValue({ role: "vendor" })
    organizationFindUniqueMock.mockResolvedValue(vendorOrg)
    await expect(
      _hookAssertCanAcceptInvitation({ userId: "u-1", organizationId: "org-1" }),
    ).resolves.toBeUndefined()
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

  it("refuses an email that already belongs to another organization", async () => {
    userFindFirstMock.mockResolvedValue({
      id: "u-9",
      role: "facility",
      members: [{ organizationId: "org-other" }],
    })
    await expect(
      _hookAssertInviteeAvailable({ email: "taken@example.com", organizationId: "org-1" }),
    ).rejects.toThrow(INVITEE_IN_OTHER_ORGANIZATION_MESSAGE)
    expect(organizationFindUniqueMock).not.toHaveBeenCalled()
  })

  it("refuses an existing account whose role does not match the organization portal", async () => {
    userFindFirstMock.mockResolvedValue({ id: "u-9", role: "vendor", members: [] })
    organizationFindUniqueMock.mockResolvedValue({ facility: { id: "f-1" }, vendor: null })
    await expect(
      _hookAssertInviteeAvailable({ email: "rep@example.com", organizationId: "org-1" }),
    ).rejects.toThrow(/can't join a facility organization/)
  })

  it("allows an existing unattached account whose role matches", async () => {
    userFindFirstMock.mockResolvedValue({ id: "u-9", role: "facility", members: [] })
    organizationFindUniqueMock.mockResolvedValue({ facility: { id: "f-1" }, vendor: null })
    await expect(
      _hookAssertInviteeAvailable({ email: "nurse@example.com", organizationId: "org-1" }),
    ).resolves.toBeUndefined()
  })
})
