import { describe, expect, it, vi, beforeEach } from "vitest"

const createVerificationValue = vi.fn()
const userCreate = vi.fn()
const userFindUnique = vi.fn()
const facilityFindMany = vi.fn()
const vendorFindMany = vi.fn()
const memberCount = vi.fn()
const memberCreate = vi.fn()
const assignmentCreateMany = vi.fn()
const sendEmail = vi.fn()
const accountInviteEmail = vi.fn()
const logAudit = vi.fn()
const createAccount = vi.fn()

vi.mock("@/lib/auth-server", () => ({
  auth: {
    api: {},
    $context: Promise.resolve({
      internalAdapter: {
        createAccount: (d: unknown) => createAccount(d),
        createVerificationValue: (d: unknown) => createVerificationValue(d),
      },
    }),
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi
    .fn()
    .mockResolvedValue({ user: { id: "admin-1", name: "Admin Demo" } }),
}))
vi.mock("@/lib/db", () => {
  const tx = {
    user: { create: (d: unknown) => userCreate(d) },
    facility: { findMany: (d: unknown) => facilityFindMany(d) },
    vendor: { findMany: (d: unknown) => vendorFindMany(d) },
    member: {
      count: (d: unknown) => memberCount(d),
      create: (d: unknown) => memberCreate(d),
    },
    facilityAssignment: { createMany: (d: unknown) => assignmentCreateMany(d) },
  }
  return {
    prisma: {
      user: { findFirst: (d: unknown) => userFindUnique(d) },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  }
})
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("@/lib/email", () => ({ sendEmail: (d: unknown) => sendEmail(d) }))
vi.mock("@/lib/emails/render", () => ({
  accountInviteEmail: (p: unknown) => {
    accountInviteEmail(p)
    return Promise.resolve({ subject: "s", html: "h", text: "t" })
  },
}))
vi.mock("@/lib/site-url", () => ({ appUrl: "https://tydei.com" }))

import { adminCreateUser } from "@/lib/actions/admin/users"

const FACILITY_USER = {
  name: "Vick",
  email: "vick.kumar19@gmail.com",
  role: "facility" as const,
  facilityId: "fac-1",
}

async function createOk(input: Parameters<typeof adminCreateUser>[0]) {
  const r = await adminCreateUser(input)
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`)
  return r.data
}

async function createErr(input: unknown) {
  const r = await adminCreateUser(input as Parameters<typeof adminCreateUser>[0])
  if (r.ok) throw new Error("expected an error result")
  return r.error
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  createVerificationValue.mockResolvedValue({})
  userFindUnique.mockResolvedValue(null)
  memberCount.mockResolvedValue(0)
  memberCreate.mockResolvedValue({})
  assignmentCreateMany.mockResolvedValue({})
  sendEmail.mockResolvedValue({})
  facilityFindMany.mockResolvedValue([
    { id: "fac-1", name: "Lighthouse Surgical Center", organizationId: "org-1" },
  ])
  vendorFindMany.mockResolvedValue([
    { id: "ven-1", name: "Stryker", organizationId: "org-9" },
  ])
  userCreate.mockImplementation(
    ({ data }: { data: { role: string; email: string; name: string } }) =>
      Promise.resolve({
        id: "user-1",
        name: data.name,
        email: data.email,
        role: data.role,
        createdAt: new Date(),
      }),
  )
})

describe("no password is ever set by the admin", () => {
  it("creates the user without a credential account", async () => {
    await createOk(FACILITY_USER)
    expect(createAccount).not.toHaveBeenCalled()
  })

  it("mints a set-password token and emails a link that carries it", async () => {
    await createOk(FACILITY_USER)
    const identifier = createVerificationValue.mock.calls[0][0].identifier as string
    expect(identifier.startsWith("reset-password:")).toBe(true)
    const token = identifier.split(":")[1]
    const url = accountInviteEmail.mock.calls[0][0].url as string
    expect(url).toContain(`token=${token}`)
    expect(url).toContain("invite=1")
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it("marks the address verified so the invite isn't a dead end", async () => {
    await createOk(FACILITY_USER)
    expect(userCreate.mock.calls[0][0].data.emailVerified).toBe(true)
  })
})

describe("user and membership are written in one transaction", () => {
  it("creates the user row inside the transaction with its role", async () => {
    const r = await createOk(FACILITY_USER)
    expect(userCreate.mock.calls[0][0].data.role).toBe("facility")
    expect(r.role).toBe("facility")
  })

  it("writes nothing when the tenant can't be resolved", async () => {
    facilityFindMany.mockResolvedValueOnce([
      { id: "fac-1", name: "Orphan Clinic", organizationId: null },
    ])
    expect(await createErr(FACILITY_USER)).toMatch(/no organization yet/i)
    expect(userCreate).not.toHaveBeenCalled()
  })

  it("rejects an unknown id instead of silently granting less", async () => {
    facilityFindMany.mockResolvedValueOnce([])
    expect(await createErr({ ...FACILITY_USER, facilityId: "nope" })).toMatch(
      /unknown facility: nope/i,
    )
    expect(userCreate).not.toHaveBeenCalled()
  })
})

describe("first member of an organization can manage it", () => {
  it("makes the first member a super-tier org admin", async () => {
    memberCount.mockResolvedValueOnce(0)
    const r = await createOk(FACILITY_USER)
    expect(memberCreate).toHaveBeenCalledWith({
      data: {
        organizationId: "org-1",
        userId: "user-1",
        role: "admin",
        accessTier: "super",
      },
    })
    expect(r.accessTier).toBe("super")
  })

  it("defaults later members to the read-only user tier", async () => {
    memberCount.mockResolvedValueOnce(3)
    await createOk(FACILITY_USER)
    expect(memberCreate).toHaveBeenCalledWith({
      data: {
        organizationId: "org-1",
        userId: "user-1",
        role: "member",
        accessTier: "user",
      },
    })
  })

  it("honours an explicit tier from the dialog", async () => {
    memberCount.mockResolvedValueOnce(3)
    await createOk({ ...FACILITY_USER, accessTier: "advanced" })
    expect(memberCreate.mock.calls[0][0].data.accessTier).toBe("advanced")
  })

  it("writes a FacilityAssignment for the chosen facility", async () => {
    await createOk(FACILITY_USER)
    expect(assignmentCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [{ userId: "user-1", facilityId: "fac-1" }] }),
    )
  })

  it("uses the vendor organization for a vendor user", async () => {
    await createOk({
      name: "Rep",
      email: "rep@stryker.com",
      role: "vendor",
      vendorId: "ven-1",
    })
    expect(memberCreate.mock.calls[0][0].data.organizationId).toBe("org-9")
    expect(assignmentCreateMany).not.toHaveBeenCalled()
  })

  it("grants nothing for a platform admin", async () => {
    await createOk({ name: "Op", email: "op@tydei.com", role: "admin" })
    expect(memberCreate).not.toHaveBeenCalled()
    expect(sendEmail, "admins still get invited").toHaveBeenCalledTimes(1)
  })
})

describe("one organization per user", () => {
  it("rejects a facility and a vendor at once", async () => {
    expect(
      await createErr({ ...FACILITY_USER, vendorId: "ven-1" }),
    ).toMatch(/exactly one facility or one vendor/i)
    expect(userCreate).not.toHaveBeenCalled()
  })

  it("rejects the old multi-grant array shape", async () => {
    expect(
      await createErr({
        name: "Vick",
        email: "v@x.com",
        role: "facility",
        facilityIds: ["fac-1", "fac-2"],
      }),
    ).toBeTruthy()
    expect(userCreate).not.toHaveBeenCalled()
  })

  it("requires a facility for a facility user", async () => {
    expect(
      await createErr({ name: "Vick", email: "v@x.com", role: "facility" }),
    ).toMatch(/facility/i)
  })

  it("refuses to scope a platform admin to a tenant", async () => {
    expect(
      await createErr({ name: "Op", email: "op@x.com", role: "admin", facilityId: "fac-1" }),
    ).toMatch(/platform admins/i)
  })
})

describe("carried over from earlier fixes", () => {
  it("lowercases the email so auth lookups can find the account", async () => {
    await createOk({ ...FACILITY_USER, email: "  Vick.Kumar19@Gmail.com  " })
    expect(userCreate.mock.calls[0][0].data.email).toBe("vick.kumar19@gmail.com")
  })

  it("still returns the user when the invite email fails", async () => {
    sendEmail.mockRejectedValueOnce(new Error("Resend down"))
    const r = await createOk(FACILITY_USER)
    expect(r.id).toBe("user-1")
    expect(memberCreate, "access must still be granted").toHaveBeenCalled()
  })

  it("rejects a duplicate before writing anything", async () => {
    userFindUnique.mockResolvedValueOnce({ id: "existing" })
    expect(await createErr(FACILITY_USER)).toMatch(/already exists/i)
    expect(userCreate).not.toHaveBeenCalled()
  })

  it("looks up a duplicate case-insensitively so a mixed-case stored address clashes", async () => {
    userFindUnique.mockResolvedValueOnce({ id: "existing" })
    expect(await createErr({ ...FACILITY_USER, email: "Vick.Kumar19@Gmail.com" })).toMatch(
      /already exists/i,
    )
    expect(userFindUnique).toHaveBeenCalledWith({
      where: { email: { equals: "vick.kumar19@gmail.com", mode: "insensitive" } },
      select: { id: true },
    })
  })

  it("maps a racing unique violation to a clean message", async () => {
    userCreate.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), {
        name: "PrismaClientKnownRequestError",
        code: "P2002",
      }),
    )
    expect(await createErr(FACILITY_USER)).toBe("A user with that email already exists.")
  })
})
