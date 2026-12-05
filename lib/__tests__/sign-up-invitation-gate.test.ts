import { beforeEach, describe, expect, it, vi } from "vitest"
import { hashPassword } from "better-auth/crypto"

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  invitationFindFirst: vi.fn(),
  deliver: vi.fn(async (): Promise<boolean> => true),
  db: { user: [], account: [], session: [], verification: [] } as {
    user: Record<string, unknown>[]
    account: Record<string, unknown>[]
    session: Record<string, unknown>[]
    verification: Record<string, unknown>[]
  },
}))

vi.mock("@/lib/db", () => ({
  prisma: { invitation: { findFirst: h.invitationFindFirst } },
}))

vi.mock("@/lib/emails/auth-delivery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/emails/auth-delivery")>()),
  deliverAuthEmail: h.deliver,
}))

vi.mock("@/lib/auth-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth-server")>()
  const { betterAuth } = await import("better-auth")
  const { memoryAdapter } = await import("better-auth/adapters/memory")
  const options = actual.auth.options
  const auth = betterAuth({
    ...options,
    baseURL: "http://localhost:3000",
    secret: "test-secret-test-secret-test-secret-0123",
    database: memoryAdapter(h.db),
    plugins: [],
    rateLimit: { enabled: false },
    databaseHooks: {
      user: { create: { before: options.databaseHooks?.user?.create?.before } },
    },
  })
  return { ...actual, auth, appAuthOptions: options }
})

import { POST } from "@/app/api/auth/[...all]/route"
import { auth as appAuth } from "@/lib/auth-server"
import { hasOpenInvitation, withSignUpApproval } from "@/lib/auth/sign-up-gate"
import { SIGN_UP_INVITATION_HEADER } from "@/lib/auth/sign-up-invitation"

async function signUp(
  email: string,
  { invitationId, path = "/api/auth/sign-up/email" }: { invitationId?: string; path?: string } = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: "http://localhost:3000" }
  if (invitationId) headers[SIGN_UP_INVITATION_HEADER] = invitationId
  const res = await POST(
    new Request(`http://localhost:3000${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Someone", email, password: "correct-horse-battery" }),
    }),
  )
  const text = await res.text()
  const body = (text ? JSON.parse(text) : { token: null, user: {} }) as { token: unknown; user: Row }
  return { status: res.status, body }
}

function shape(body: { token: unknown; user: Row }, nullableKeys: string[] = []) {
  return {
    keys: Object.keys(body).sort(),
    token: body.token,
    userKeys: Object.keys(body.user)
      .filter((k) => !nullableKeys.includes(k))
      .sort(),
    emailVerified: body.user.emailVerified,
  }
}

const emails = () => h.db.user.map((u) => u.email).sort()

beforeEach(async () => {
  vi.clearAllMocks()
  h.db.user.splice(0, h.db.user.length, {
    id: "u-existing",
    name: "Existing",
    email: "existing@example.com",
    emailVerified: true,
    image: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  h.db.account.splice(0, h.db.account.length, {
    id: "a-existing",
    userId: "u-existing",
    providerId: "credential",
    accountId: "u-existing",
    password: await hashPassword("whatever-password"),
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  h.db.session.splice(0)
  h.db.verification.splice(0)
  h.invitationFindFirst.mockImplementation(
    async (args: { where: { id: string; email: { equals: string } } }) =>
      args.where.id === "inv-1" && args.where.email.equals === "invited@example.com" ? { id: "inv-1" } : null,
  )
})

describe("sign-up through the Next route handler is by invitation only", () => {
  it("creates no account for an uninvited email and sends no email", async () => {
    const res = await signUp("stranger@example.com")
    expect(res.status).toBe(200)
    expect(emails()).toEqual(["existing@example.com"])
    expect(h.deliver).not.toHaveBeenCalled()
  })

  it("creates the account when the request carries the open invitation's id", async () => {
    const res = await signUp("Invited@Example.com", { invitationId: "inv-1" })
    expect(res.status).toBe(200)
    expect(emails()).toEqual(["existing@example.com", "invited@example.com"])
  })

  it("refuses an invited email without the invitation id, so nobody can pre-register an invitee", async () => {
    const attacker = await signUp("invited@example.com")
    const wrongId = await signUp("invited@example.com", { invitationId: "inv-guess" })
    const existing = await signUp("existing@example.com")
    expect(emails()).toEqual(["existing@example.com"])
    expect(h.deliver).not.toHaveBeenCalled()
    expect(shape(attacker.body)).toEqual(shape(existing.body))
    expect(shape(wrongId.body)).toEqual(shape(existing.body))
  })

  it("refuses an invitation id that belongs to another email", async () => {
    await signUp("stranger@example.com", { invitationId: "inv-1" })
    expect(emails()).toEqual(["existing@example.com"])
  })

  it("answers without waiting for the verification email", async () => {
    h.deliver.mockImplementationOnce(() => new Promise<boolean>(() => undefined))
    const res = await Promise.race([
      signUp("invited@example.com", { invitationId: "inv-1" }),
      new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 2_000)),
    ])
    expect(res).not.toBe("timeout")
    expect(h.deliver).toHaveBeenCalledTimes(1)
  })

  it("refuses a trailing-slash path too", async () => {
    await signUp("stranger@example.com", { path: "/api/auth/sign-up/email/" })
    expect(emails()).toEqual(["existing@example.com"])
  })

  it("answers existing, invited and uninvited emails with the same status and body shape", async () => {
    const existing = await signUp("existing@example.com")
    const invited = await signUp("invited@example.com", { invitationId: "inv-1" })
    const uninvited = await signUp("stranger@example.com")
    expect(new Set([existing.status, invited.status, uninvited.status])).toEqual(new Set([200]))
    expect(shape(uninvited.body)).toEqual(shape(existing.body))
    expect(shape(invited.body, ["image"])).toEqual(shape(existing.body, ["image"]))
  })

  it("a concurrent request without the invitation id creates nothing while an invited sign-up is in flight", async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => {
      release = r
    })
    let entered: () => void = () => undefined
    const inside = new Promise<void>((r) => {
      entered = r
    })
    const inFlight = withSignUpApproval("invited@example.com", async () => {
      entered()
      await held
    })
    await inside
    const attacker = await signUp("invited@example.com")
    release()
    await inFlight
    expect(attacker.status).toBe(200)
    expect(emails()).toEqual(["existing@example.com"])
  })

  it("does not query invitations when the request has no invitation id", async () => {
    await signUp("invited@example.com")
    expect(h.invitationFindFirst).not.toHaveBeenCalled()
  })

  it("leaves no approval behind after an invited sign-up", async () => {
    await signUp("invited@example.com", { invitationId: "inv-1" })
    h.db.user.splice(1)
    h.invitationFindFirst.mockResolvedValue(null)
    await signUp("invited@example.com", { invitationId: "inv-1" })
    expect(emails()).toEqual(["existing@example.com"])
  })

  it("the user-create hook refuses any create the route handler did not approve", async () => {
    const before = appAuth.options.databaseHooks?.user?.create?.before
    expect(before).toBeTypeOf("function")
    await expect(
      before!({ id: "x", email: "invited@example.com", name: "x", emailVerified: false, createdAt: new Date(), updatedAt: new Date() }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it("looks the invitation up by id and email, case-insensitively, pending and unexpired only", async () => {
    const now = new Date("2026-12-05T00:00:00Z")
    await hasOpenInvitation("inv-1", "  Invited@Example.COM ", now)
    expect(h.invitationFindFirst).toHaveBeenCalledWith({
      where: {
        id: "inv-1",
        email: { equals: "invited@example.com", mode: "insensitive" },
        status: "pending",
        expiresAt: { gt: now },
      },
      select: { id: true },
    })
  })
})
