import { describe, expect, it, vi, beforeEach } from "vitest"

const m = {
  userFindUnique: vi.fn(),
  userFindFirst: vi.fn(),
  userFindMany: vi.fn(),
  userCount: vi.fn(),
  userGroupBy: vi.fn(),
  userUpdate: vi.fn(),
  userDelete: vi.fn(),
  userDeleteMany: vi.fn(),
  sessionDeleteMany: vi.fn(),
  auditGroupBy: vi.fn(),
  renewalNoteCount: vi.fn(),
  insightFlagCount: vi.fn(),
  contractCount: vi.fn(),
  paymentCount: vi.fn(),
  creditCount: vi.fn(),
  renewalTaskCount: vi.fn(),
  memberDeleteMany: vi.fn(),
  memberCount: vi.fn(),
  memberCreate: vi.fn(),
  memberUpdateMany: vi.fn(),
  memberFindMany: vi.fn(),
  assignmentDeleteMany: vi.fn(),
  assignmentCreateMany: vi.fn(),
  divisionMemberDeleteMany: vi.fn(),
  facilityFindMany: vi.fn(),
  vendorFindMany: vi.fn(),
  queryRaw: vi.fn(),
  transaction: vi.fn(),
}
const logAudit = vi.fn()
const sendEmail = vi.fn()
const adminEmailChangedEmail = vi.fn()

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi
    .fn()
    .mockResolvedValue({ user: { id: "caller-admin", name: "Admin Demo" } }),
}))
vi.mock("@/lib/auth-server", () => ({
  auth: { api: {}, $context: Promise.resolve({}) },
}))
vi.mock("@/lib/db", () => {
  const client = {
    user: {
      findUnique: (a: unknown) => m.userFindUnique(a),
      findFirst: (a: unknown) => m.userFindFirst(a),
      findMany: (a: unknown) => m.userFindMany(a),
      count: (a: unknown) => m.userCount(a),
      groupBy: (a: unknown) => m.userGroupBy(a),
      update: (a: unknown) => m.userUpdate(a),
      delete: (a: unknown) => m.userDelete(a),
      deleteMany: (a: unknown) => m.userDeleteMany(a),
    },
    session: { deleteMany: (a: unknown) => m.sessionDeleteMany(a) },
    auditLog: { groupBy: (a: unknown) => m.auditGroupBy(a) },
    renewalNote: { count: (a: unknown) => m.renewalNoteCount(a) },
    rebateInsightFlag: { count: (a: unknown) => m.insightFlagCount(a) },
    contract: { count: (a: unknown) => m.contractCount(a) },
    payment: { count: (a: unknown) => m.paymentCount(a) },
    credit: { count: (a: unknown) => m.creditCount(a) },
    renewalTask: { count: (a: unknown) => m.renewalTaskCount(a) },
    member: {
      deleteMany: (a: unknown) => m.memberDeleteMany(a),
      count: (a: unknown) => m.memberCount(a),
      create: (a: unknown) => m.memberCreate(a),
      updateMany: (a: unknown) => m.memberUpdateMany(a),
      findMany: (a: unknown) => m.memberFindMany(a),
    },
    facilityAssignment: {
      deleteMany: (a: unknown) => m.assignmentDeleteMany(a),
      createMany: (a: unknown) => m.assignmentCreateMany(a),
    },
    divisionMember: { deleteMany: (a: unknown) => m.divisionMemberDeleteMany(a) },
    facility: { findMany: (a: unknown) => m.facilityFindMany(a) },
    vendor: { findMany: (a: unknown) => m.vendorFindMany(a) },
    $queryRaw: (...a: unknown[]) => m.queryRaw(...a),
  }
  return {
    prisma: {
      ...client,
      $transaction: (fn: (tx: typeof client) => unknown, opts?: unknown) => {
        m.transaction(opts)
        return fn(client)
      },
    },
  }
})
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("@/lib/email", () => ({ sendEmail: (d: unknown) => sendEmail(d) }))
vi.mock("@/lib/emails/render", () => ({
  adminEmailChangedEmail: (p: unknown) => {
    adminEmailChangedEmail(p)
    return Promise.resolve({ subject: "s", html: "h", text: "t" })
  },
}))

import {
  adminBulkDeleteUsers,
  adminDeleteUser,
  adminGetUsers,
  adminSetUserAccess,
  adminSetUserActive,
  adminUpdateUser,
} from "@/lib/actions/admin/users"
import type { SafeResult } from "@/lib/actions/safe-result"

function ok<T>(r: SafeResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`)
  return r.data
}
function err<T>(r: SafeResult<T>): string {
  if (r.ok) throw new Error("expected an error result")
  return r.error
}

function membership(over: {
  id?: string
  role?: string
  accessTier?: string
  organizationId?: string
  name?: string
  facilityId?: string | null
  vendorId?: string | null
} = {}) {
  return {
    id: over.id ?? "mem-1",
    role: over.role ?? "member",
    accessTier: over.accessTier ?? "user",
    organizationId: over.organizationId ?? "org-1",
    organization: {
      name: over.name ?? "Lighthouse Surgical Center",
      facility: over.facilityId === null ? null : { id: over.facilityId ?? "fac-1" },
      vendor: over.vendorId ? { id: over.vendorId } : null,
    },
  }
}

function existingUser(over: {
  role?: string
  email?: string
  members?: ReturnType<typeof membership>[]
} = {}) {
  return {
    email: over.email ?? "t@x.com",
    name: "T",
    role: over.role ?? "facility",
    members: over.members ?? [membership()],
  }
}

function admins(...ids: string[]) {
  m.queryRaw.mockResolvedValue(ids.map((id) => ({ id })))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  m.auditGroupBy.mockResolvedValue([])
  for (const c of [
    m.renewalNoteCount,
    m.insightFlagCount,
    m.contractCount,
    m.paymentCount,
    m.creditCount,
    m.renewalTaskCount,
  ]) {
    c.mockResolvedValue(0)
  }
  admins("caller-admin", "other-admin")
  m.userFindUnique.mockImplementation((a: { where: { id?: string; email?: string } }) =>
    Promise.resolve(a.where.email ? null : existingUser()),
  )
  m.userFindFirst.mockResolvedValue(null)
  m.userDelete.mockResolvedValue({})
  m.userDeleteMany.mockResolvedValue({ count: 1 })
  m.sessionDeleteMany.mockResolvedValue({ count: 2 })
  m.memberCount.mockResolvedValue(2)
  m.memberCreate.mockResolvedValue({})
  m.memberUpdateMany.mockResolvedValue({ count: 1 })
  m.memberFindMany.mockResolvedValue([])
  m.facilityFindMany.mockResolvedValue([
    { id: "fac-2", name: "Summit General", organizationId: "org-2" },
  ])
  m.vendorFindMany.mockResolvedValue([
    { id: "ven-1", name: "Stryker", organizationId: "org-9" },
  ])
  sendEmail.mockResolvedValue({})
  m.userUpdate.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({
      id: "u1",
      name: (data.name as string) ?? "T",
      email: (data.email as string) ?? "t@x.com",
      role: (data.role as string) ?? "facility",
      createdAt: new Date(),
      deactivatedAt: data.deactivatedAt ?? null,
    }),
  )
})

describe("hard delete", () => {
  it("refuses when the user has audit history, and names deactivation", async () => {
    m.auditGroupBy.mockResolvedValue([{ userId: "u1", _count: { _all: 468 } }])
    const msg = err(await adminDeleteUser("u1"))
    expect(msg).toMatch(/468 audit-log entries/)
    expect(msg).toMatch(/deactivate/i)
    expect(m.userDelete).not.toHaveBeenCalled()
    expect(m.sessionDeleteMany, "sessions must survive a refused delete").not.toHaveBeenCalled()
  })

  it("also counts renewal notes and insight flags as blockers", async () => {
    m.renewalNoteCount.mockResolvedValueOnce(2)
    expect(err(await adminDeleteUser("u1"))).toMatch(/2 renewal note/)
  })

  it.each([
    ["contracts", "contractCount", /1 contract\(s\) they created/],
    ["payments", "paymentCount", /1 payment\(s\) they recorded/],
    ["credits", "creditCount", /1 credit\(s\) they recorded/],
    ["renewal tasks", "renewalTaskCount", /1 renewal task\(s\) they completed/],
  ] as const)("blocks on %s instead of silently nulling provenance", async (_l, key, re) => {
    m[key].mockResolvedValueOnce(1)
    const msg = err(await adminDeleteUser("u1"))
    expect(msg).toMatch(re)
    expect(msg).toMatch(/deactivate/i)
    expect(m.userDelete).not.toHaveBeenCalled()
  })

  it("deletes a user with no history inside one transaction", async () => {
    ok(await adminDeleteUser("u1"))
    expect(m.transaction).toHaveBeenCalledTimes(1)
    expect(m.sessionDeleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } })
    expect(m.userDelete).toHaveBeenCalledWith({ where: { id: "u1" } })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user.deleted" }),
    )
  })

  it("refuses to delete the last active admin", async () => {
    admins("the-admin")
    expect(err(await adminDeleteUser("the-admin"))).toMatch(/last active platform admin/i)
    expect(m.userDelete).not.toHaveBeenCalled()
  })

  it("allows deleting an admin while another remains", async () => {
    ok(await adminDeleteUser("other-admin"))
    expect(m.userDelete).toHaveBeenCalledTimes(1)
  })

  it("refuses to delete the caller", async () => {
    expect(err(await adminDeleteUser("caller-admin"))).toMatch(/your own account/i)
  })

  it("bulk delete is guarded and transactional", async () => {
    m.auditGroupBy.mockResolvedValueOnce([{ userId: "a", _count: { _all: 5 } }])
    expect(err(await adminBulkDeleteUsers(["a", "b"]))).toMatch(/can't be deleted/i)
    expect(m.userDeleteMany).not.toHaveBeenCalled()
    expect(m.sessionDeleteMany).not.toHaveBeenCalled()
  })

  it("bulk delete refuses to remove every admin at once", async () => {
    admins("x", "y")
    expect(err(await adminBulkDeleteUsers(["x", "y"]))).toMatch(/last active platform admin/i)
  })
})

describe("last-admin guard is race-safe", () => {
  it("locks the active admin rows FOR UPDATE inside the transaction", async () => {
    ok(await adminSetUserActive("other-admin", false))
    const sql = (m.queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?")
    expect(sql).toMatch(/FOR UPDATE/)
    expect(sql).toMatch(/role = 'admin'/)
    expect(sql).toMatch(/"deactivatedAt" IS NULL/)
  })

  it("the second of two concurrent demotions sees the first and refuses", async () => {
    admins("caller-admin", "other-admin")
    ok(await adminSetUserActive("other-admin", false))
    admins("caller-admin")
    expect(err(await adminSetUserActive("caller-admin", false))).toMatch(/your own account/i)
    admins("a1")
    expect(err(await adminSetUserActive("a1", false))).toMatch(/last active platform admin/i)
  })
})

describe("deactivate", () => {
  it("stamps deactivatedAt and revokes every session", async () => {
    ok(await adminSetUserActive("u1", false))
    expect(m.userUpdate.mock.calls[0][0].data.deactivatedAt).toBeInstanceOf(Date)
    expect(m.sessionDeleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } })
  })

  it("reactivating clears the stamp and does not revoke", async () => {
    ok(await adminSetUserActive("u1", true))
    expect(m.userUpdate.mock.calls[0][0].data.deactivatedAt).toBeNull()
    expect(m.sessionDeleteMany).not.toHaveBeenCalled()
  })

  it("refuses to deactivate the last active admin", async () => {
    admins("the-admin")
    expect(err(await adminSetUserActive("the-admin", false))).toMatch(
      /last active platform admin/i,
    )
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it("refuses to deactivate yourself", async () => {
    expect(err(await adminSetUserActive("caller-admin", false))).toMatch(/your own account/i)
  })

  it("rejects a non-boolean active flag", async () => {
    expect(
      (await adminSetUserActive("u1", "no" as unknown as boolean)).ok,
    ).toBe(false)
    expect(m.userUpdate).not.toHaveBeenCalled()
  })
})

describe("update input is validated and whitelisted", () => {
  it("cannot sneak deactivatedAt past the self/last-admin guards", async () => {
    const r = await adminUpdateUser("u1", {
      deactivatedAt: null,
    } as unknown as Parameters<typeof adminUpdateUser>[1])
    expect(err(r)).toBeTruthy()
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it("rejects the phantom organizationId field", async () => {
    const r = await adminUpdateUser("u1", {
      organizationId: "org-x",
    } as unknown as Parameters<typeof adminUpdateUser>[1])
    expect(r.ok).toBe(false)
  })

  it("writes only name/email/role to the user row", async () => {
    ok(await adminUpdateUser("u1", { name: "New Name" }))
    expect(m.userUpdate.mock.calls[0][0].data).toEqual({ name: "New Name" })
  })

  it("returns a clean message for a duplicate email", async () => {
    m.userFindFirst.mockResolvedValue({ id: "someone-else" })
    expect(err(await adminUpdateUser("u1", { email: "taken@x.com" }))).toBe(
      "A user with that email already exists.",
    )
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it("maps a racing P2002 to the same clean message", async () => {
    m.userUpdate.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), {
        name: "PrismaClientKnownRequestError",
        code: "P2002",
      }),
    )
    expect(err(await adminUpdateUser("u1", { email: "race@x.com" }))).toBe(
      "A user with that email already exists.",
    )
  })
})

describe("role change", () => {
  it("refuses to demote the last admin", async () => {
    m.userFindUnique.mockResolvedValueOnce(existingUser({ role: "admin", members: [] }))
    admins("the-admin")
    expect(
      err(await adminUpdateUser("the-admin", { role: "facility", facilityId: "fac-2" })),
    ).toMatch(/last active platform admin/i)
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it("refuses to demote yourself", async () => {
    m.userFindUnique.mockResolvedValueOnce(existingUser({ role: "admin", members: [] }))
    expect(
      err(await adminUpdateUser("caller-admin", { role: "facility", facilityId: "fac-2" })),
    ).toMatch(/your own account/i)
  })

  it("facility to vendor requires choosing the vendor", async () => {
    expect(err(await adminUpdateUser("u1", { role: "vendor" }))).toMatch(
      /requires choosing the vendor/i,
    )
    expect(m.userUpdate).not.toHaveBeenCalled()
    expect(m.memberDeleteMany).not.toHaveBeenCalled()
  })

  it("facility to vendor replaces the membership atomically and revokes sessions", async () => {
    ok(await adminUpdateUser("u1", { role: "vendor", vendorId: "ven-1" }))
    expect(m.transaction).toHaveBeenCalledTimes(1)
    expect(m.memberDeleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } })
    expect(m.assignmentDeleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } })
    expect(m.divisionMemberDeleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } })
    expect(m.memberCreate).toHaveBeenCalledWith({
      data: { organizationId: "org-9", userId: "u1", role: "member", accessTier: "user" },
    })
    expect(m.userUpdate.mock.calls[0][0].data).toEqual({ role: "vendor" })
    expect(m.sessionDeleteMany).toHaveBeenCalledTimes(1)
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.role_changed",
        metadata: expect.objectContaining({
          previousRole: "facility",
          newRole: "vendor",
          previousOrganization: "Lighthouse Surgical Center",
          newOrganization: "Stryker",
        }),
      }),
    )
  })

  it("promotion to admin needs confirmation before dropping the membership", async () => {
    expect(err(await adminUpdateUser("u1", { role: "admin" }))).toMatch(/confirm/i)
    expect(m.memberDeleteMany).not.toHaveBeenCalled()
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it("confirmed promotion removes the tenant membership and audits old and new role", async () => {
    ok(await adminUpdateUser("u1", { role: "admin", confirmRemoveMembership: true }))
    expect(m.memberDeleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } })
    expect(m.memberCreate).not.toHaveBeenCalled()
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.role_changed",
        metadata: expect.objectContaining({
          previousRole: "facility",
          newRole: "admin",
          membershipRemoved: true,
        }),
      }),
    )
  })

  it("demotion records both roles and grants the chosen facility", async () => {
    m.userFindUnique.mockResolvedValueOnce(existingUser({ role: "admin", members: [] }))
    m.memberCount.mockResolvedValueOnce(0)
    ok(await adminUpdateUser("other-admin", { role: "facility", facilityId: "fac-2" }))
    expect(m.memberCreate).toHaveBeenCalledWith({
      data: { organizationId: "org-2", userId: "other-admin", role: "admin", accessTier: "super" },
    })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ previousRole: "admin", newRole: "facility" }),
      }),
    )
  })

  it("moving to another facility in the same portal replaces the membership", async () => {
    ok(await adminUpdateUser("u1", { facilityId: "fac-2" }))
    expect(m.memberDeleteMany).toHaveBeenCalled()
    expect(m.memberCreate.mock.calls[0][0].data.organizationId).toBe("org-2")
  })

  it("re-sending the current facility is not a move", async () => {
    ok(await adminUpdateUser("u1", { facilityId: "fac-1", name: "Renamed" }))
    expect(m.memberDeleteMany).not.toHaveBeenCalled()
    expect(m.sessionDeleteMany).not.toHaveBeenCalled()
  })
})

describe("access tier changes", () => {
  it("edit dialog can change the tier of the existing membership", async () => {
    ok(await adminUpdateUser("u1", { accessTier: "super" }))
    expect(m.memberUpdateMany).toHaveBeenCalledWith({
      where: { id: "mem-1", userId: "u1" },
      data: { accessTier: "super", role: "member" },
    })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user.access_changed" }),
    )
  })

  it("adminSetUserAccess changes tier and org role and audits both values", async () => {
    m.userFindUnique.mockResolvedValueOnce({ role: "facility", members: [membership()] })
    const r = ok(await adminSetUserAccess("u1", { accessTier: "advanced", orgRole: "admin" }))
    expect(r).toEqual({ accessTier: "advanced", orgRole: "admin" })
    expect(m.memberUpdateMany).toHaveBeenCalledWith({
      where: { id: "mem-1", userId: "u1" },
      data: { accessTier: "advanced", role: "admin" },
    })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.access_changed",
        metadata: expect.objectContaining({
          previousAccessTier: "user",
          accessTier: "advanced",
          previousOrgRole: "member",
          orgRole: "admin",
        }),
      }),
    )
  })

  it("refuses to strip the last org admin of their admin role", async () => {
    m.userFindUnique.mockResolvedValueOnce({
      role: "facility",
      members: [membership({ role: "admin", accessTier: "super" })],
    })
    m.memberFindMany.mockResolvedValueOnce([{ role: "member" }])
    expect(err(await adminSetUserAccess("u1", { orgRole: "member" }))).toMatch(/last admin/i)
    expect(m.memberUpdateMany).not.toHaveBeenCalled()
  })

  it("locks the organization's member rows before counting its remaining admins", async () => {
    m.userFindUnique.mockResolvedValueOnce({
      role: "facility",
      members: [membership({ role: "admin", accessTier: "super" })],
    })
    m.memberFindMany.mockResolvedValueOnce([{ role: "member" }])
    await adminSetUserAccess("u1", { orgRole: "member" })
    const lock = m.queryRaw.mock.calls.find(([sql]) =>
      (sql as TemplateStringsArray).join("?").includes('FROM "member"'),
    )
    expect(lock).toBeDefined()
    expect((lock![0] as TemplateStringsArray).join("?")).toMatch(/FOR UPDATE/)
    expect(m.queryRaw.mock.invocationCallOrder[m.queryRaw.mock.calls.indexOf(lock!)]).toBeLessThan(
      m.memberFindMany.mock.invocationCallOrder.at(-1)!,
    )
  })

  it("keeps a vendor sub-role and skips the last-admin check when only the tier changes", async () => {
    m.userFindUnique.mockResolvedValueOnce({
      role: "vendor",
      members: [membership({ role: "admin:owner", accessTier: "advanced", vendorId: "ven-1" })],
    })
    ok(await adminSetUserAccess("u1", { accessTier: "super" }))
    expect(m.memberFindMany).not.toHaveBeenCalled()
    expect(m.memberUpdateMany.mock.calls[0][0].data).toEqual({
      accessTier: "super",
      role: "admin:owner",
    })
  })

  it("refuses for a platform admin", async () => {
    m.userFindUnique.mockResolvedValueOnce({ role: "admin", members: [] })
    expect(err(await adminSetUserAccess("u1", { accessTier: "super" }))).toMatch(
      /platform admins/i,
    )
  })

  it("rejects an unknown tier", async () => {
    const r = await adminSetUserAccess("u1", {
      accessTier: "god",
    } as unknown as Parameters<typeof adminSetUserAccess>[1])
    expect(r.ok).toBe(false)
  })
})

describe("an organization keeps an active admin when users leave it", () => {
  type FindManyArgs = {
    where: { userId?: { in?: string[]; notIn?: string[] }; organizationId?: string }
  }

  function orgState(opts: {
    leaving: Array<{ role: string; organizationId?: string; name?: string }>
    remaining: string[]
  }) {
    m.memberFindMany.mockImplementation((a: FindManyArgs) => {
      if (a.where.userId?.in) {
        return Promise.resolve(
          opts.leaving.map((l) => ({
            role: l.role,
            organizationId: l.organizationId ?? "org-1",
            organization: { name: l.name ?? "Lighthouse Surgical Center" },
          })),
        )
      }
      return Promise.resolve(opts.remaining.map((role) => ({ role })))
    })
  }

  it("blocks deleting the last active admin of an org that has other members", async () => {
    orgState({ leaving: [{ role: "admin" }], remaining: ["member", "member"] })
    expect(err(await adminDeleteUser("u1"))).toMatch(
      /leave Lighthouse Surgical Center without an active admin/,
    )
    expect(m.userDelete).not.toHaveBeenCalled()
  })

  it("only counts active remaining members", async () => {
    orgState({ leaving: [{ role: "owner" }], remaining: ["member"] })
    await adminDeleteUser("u1")
    const remainingQuery = m.memberFindMany.mock.calls
      .map((c) => c[0] as FindManyArgs & { where: { user?: unknown } })
      .find((a) => a.where.organizationId === "org-1")
    expect(remainingQuery?.where).toEqual({
      organizationId: "org-1",
      userId: { notIn: ["u1"] },
      user: { deactivatedAt: null },
    })
  })

  it("allows deleting an admin when another active admin remains", async () => {
    orgState({ leaving: [{ role: "admin" }], remaining: ["member", "owner"] })
    expect(ok(await adminDeleteUser("u1"))).toEqual({ deleted: 1 })
  })

  it("allows the last member of an org to leave", async () => {
    orgState({ leaving: [{ role: "admin" }], remaining: [] })
    expect(ok(await adminDeleteUser("u1"))).toEqual({ deleted: 1 })
  })

  it("does not block a plain member leaving an org that already lacks an admin", async () => {
    orgState({ leaving: [{ role: "member" }], remaining: ["member"] })
    expect(ok(await adminDeleteUser("u1"))).toEqual({ deleted: 1 })
  })

  it("blocks a bulk delete that removes every admin of an org", async () => {
    orgState({ leaving: [{ role: "admin" }, { role: "owner" }], remaining: ["member"] })
    expect(err(await adminBulkDeleteUsers(["u1", "u2"]))).toMatch(/without an active admin/)
    expect(m.userDeleteMany).not.toHaveBeenCalled()
  })

  it("blocks deactivating the last active admin", async () => {
    orgState({ leaving: [{ role: "admin" }], remaining: ["member"] })
    expect(err(await adminSetUserActive("u1", false))).toMatch(/without an active admin/)
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it("does not run the guard when reactivating", async () => {
    orgState({ leaving: [{ role: "admin" }], remaining: ["member"] })
    ok(await adminSetUserActive("u1", true))
    expect(m.memberFindMany).not.toHaveBeenCalled()
  })

  it("blocks moving the last admin to another tenant", async () => {
    orgState({ leaving: [{ role: "admin" }], remaining: ["member"] })
    expect(err(await adminUpdateUser("u1", { role: "vendor", vendorId: "ven-1" }))).toMatch(
      /without an active admin/,
    )
    expect(m.memberDeleteMany).not.toHaveBeenCalled()
    const leavingQuery = m.memberFindMany.mock.calls[0][0] as { where: unknown }
    expect(leavingQuery.where).toEqual({
      userId: { in: ["u1"] },
      user: { deactivatedAt: null },
      NOT: { organizationId: "org-9" },
    })
  })

  it("blocks making the last org admin a platform admin", async () => {
    orgState({ leaving: [{ role: "admin" }], remaining: ["member"] })
    expect(
      err(await adminUpdateUser("u1", { role: "admin", confirmRemoveMembership: true })),
    ).toMatch(/without an active admin/)
    expect(m.memberDeleteMany).not.toHaveBeenCalled()
  })
})

describe("email change", () => {
  it("notifies the PREVIOUS address and audits both values", async () => {
    m.userFindUnique.mockImplementation((a: { where: { id?: string; email?: string } }) =>
      Promise.resolve(a.where.email ? null : existingUser({ email: "old@x.com" })),
    )
    ok(await adminUpdateUser("u1", { email: "New@X.com" }))
    expect(sendEmail.mock.calls[0][0].to).toBe("old@x.com")
    expect(adminEmailChangedEmail.mock.calls[0][0]).toMatchObject({
      previousEmail: "old@x.com",
      newEmail: "new@x.com",
    })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.email_changed",
        metadata: expect.objectContaining({
          previousEmail: "old@x.com",
          newEmail: "new@x.com",
        }),
      }),
    )
    expect(m.sessionDeleteMany).toHaveBeenCalledTimes(1)
  })

  it("still applies the change when the warning email fails", async () => {
    sendEmail.mockRejectedValueOnce(new Error("Resend down"))
    const r = ok(await adminUpdateUser("u1", { email: "new@x.com" }))
    expect(r.email).toBe("new@x.com")
  })

  it("does not notify when the email is unchanged", async () => {
    ok(await adminUpdateUser("u1", { email: "t@x.com", name: "New Name" }))
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it("treats a re-sent address that differs only in case from the stored one as unchanged", async () => {
    m.userFindUnique.mockImplementation(() =>
      Promise.resolve(existingUser({ email: "Mixed.Case@X.com" })),
    )
    ok(await adminUpdateUser("u1", { email: "mixed.case@x.com", name: "New Name" }))
    expect(sendEmail).not.toHaveBeenCalled()
    expect(m.sessionDeleteMany).not.toHaveBeenCalled()
    expect(m.userFindFirst).not.toHaveBeenCalled()
    expect(m.userUpdate.mock.calls[0][0].data).not.toHaveProperty("email")
  })

  it("checks for a clash case-insensitively, excluding the user's own row", async () => {
    m.userFindFirst.mockResolvedValue({ id: "someone-else" })
    expect(err(await adminUpdateUser("u1", { email: "Taken@X.com" }))).toBe(
      "A user with that email already exists.",
    )
    expect(m.userFindFirst).toHaveBeenCalledWith({
      where: {
        email: { equals: "taken@x.com", mode: "insensitive" },
        NOT: { id: "u1" },
      },
      select: { id: true },
    })
    expect(m.userUpdate).not.toHaveBeenCalled()
  })
})

describe("listing is server-paginated and server-counted", () => {
  beforeEach(() => {
    m.userGroupBy.mockResolvedValue([
      { role: "facility", _count: { _all: 40 } },
      { role: "vendor", _count: { _all: 25 } },
      { role: "admin", _count: { _all: 3 } },
    ])
    m.userCount.mockImplementation((a: { where: Record<string, unknown> }) =>
      Promise.resolve("deactivatedAt" in a.where ? 60 : "OR" in a.where ? 7 : 68),
    )
    m.userFindMany.mockResolvedValue([])
  })

  it("returns stats over all users, not the loaded page", async () => {
    const r = ok(await adminGetUsers({}))
    expect(r.stats).toEqual({ total: 68, active: 60, facility: 40, vendor: 25, admin: 3 })
    expect(r.total).toBe(68)
    expect(r.pageCount).toBe(4)
  })

  it("searches name and email case-insensitively on the server", async () => {
    const r = ok(await adminGetUsers({ search: "  Vick ", page: 1 }))
    const where = m.userFindMany.mock.calls[0][0].where
    expect(where.OR).toEqual([
      { name: { contains: "Vick", mode: "insensitive" } },
      { email: { contains: "Vick", mode: "insensitive" } },
    ])
    expect(r.total).toBe(7)
    expect(r.search).toBe("Vick")
  })

  it("clamps pageSize to 200 and page into range", async () => {
    const r = ok(await adminGetUsers({ pageSize: 10_000, page: 99 }))
    expect(r.pageSize).toBe(200)
    expect(r.page).toBe(1)
    expect(m.userFindMany.mock.calls[0][0].take).toBe(200)
    expect(m.userFindMany.mock.calls[0][0].skip).toBe(0)
  })

  it("pages with skip/take", async () => {
    ok(await adminGetUsers({ page: 3 }))
    expect(m.userFindMany.mock.calls[0][0]).toMatchObject({ skip: 40, take: 20 })
  })

  it("filters to members of a facility's organization and names it", async () => {
    const r = ok(await adminGetUsers({ facilityId: "fac-2" }))
    expect(r.tenantFilter).toEqual({ kind: "facility", id: "fac-2", name: "Summit General" })
    expect(m.userFindMany.mock.calls[0][0].where).toEqual({
      members: { some: { organization: { facility: { is: { id: "fac-2" } } } } },
    })
    expect(m.userCount).toHaveBeenCalledWith({
      where: { members: { some: { organization: { facility: { is: { id: "fac-2" } } } } } },
    })
  })

  it("filters to members of a vendor's organization, combined with role", async () => {
    const r = ok(await adminGetUsers({ vendorId: "ven-1", role: "vendor" }))
    expect(r.tenantFilter?.name).toBe("Stryker")
    expect(m.userFindMany.mock.calls[0][0].where).toEqual({
      role: "vendor",
      members: { some: { organization: { vendor: { is: { id: "ven-1" } } } } },
    })
  })

  it("rejects an unknown tenant id", async () => {
    m.facilityFindMany.mockResolvedValueOnce([])
    expect(err(await adminGetUsers({ facilityId: "nope" }))).toMatch(/unknown facility: nope/i)
    expect(m.userFindMany).not.toHaveBeenCalled()
  })

  it("rejects filtering by a facility and a vendor at once", async () => {
    expect(err(await adminGetUsers({ facilityId: "fac-2", vendorId: "ven-1" }))).toMatch(
      /one facility or one vendor/i,
    )
  })

  it("is admin-gated", async () => {
    const { requireAdmin } = await import("@/lib/actions/auth")
    ok(await adminGetUsers({ facilityId: "fac-2" }))
    expect(requireAdmin).toHaveBeenCalled()
  })

  it("orders the row's membership deterministically", async () => {
    ok(await adminGetUsers({}))
    expect(m.userFindMany.mock.calls[0][0].select.members.orderBy).toEqual([
      { createdAt: "asc" },
      { id: "asc" },
    ])
  })
})
