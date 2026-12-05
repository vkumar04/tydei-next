import { beforeEach, describe, expect, it, vi } from "vitest"
import { hashPassword } from "better-auth/crypto"

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  invitationFindFirst: vi.fn(),
  sendVerificationEmail: vi.fn(async () => undefined),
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
    emailVerification: { ...options.emailVerification, sendVerificationEmail: h.sendVerificationEmail },
    databaseHooks: {
      user: { create: { before: options.databaseHooks?.user?.create?.before } },
    },
  })
  return { ...actual, auth, appAuthOptions: options }
})

import { POST } from "@/app/api/auth/[...all]/route"
import { auth as appAuth } from "@/lib/auth-server"
import { hasOpenInvitationForEmail } from "@/lib/auth/sign-up-gate"

async function signUp(email: string, path = "/api/auth/sign-up/email") {
  const res = await POST(
    new Request(`http://localhost:3000${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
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
  h.invitationFindFirst.mockImplementation(async (args: { where: { email: { equals: string } } }) =>
    args.where.email.equals === "invited@example.com" ? { id: "inv-1" } : null,
  )
})

describe("sign-up through the Next route handler is by invitation only", () => {
  it("creates no account for an uninvited email and sends no email", async () => {
    const res = await signUp("stranger@example.com")
    expect(res.status).toBe(200)
    expect(emails()).toEqual(["existing@example.com"])
    expect(h.sendVerificationEmail).not.toHaveBeenCalled()
  })

  it("creates the account for an email with an open invitation", async () => {
    const res = await signUp("Invited@Example.com")
    expect(res.status).toBe(200)
    expect(emails()).toEqual(["existing@example.com", "invited@example.com"])
  })

  it("refuses a trailing-slash path too", async () => {
    await signUp("stranger@example.com", "/api/auth/sign-up/email/")
    expect(emails()).toEqual(["existing@example.com"])
  })

  it("answers existing, invited and uninvited emails with the same status and body shape", async () => {
    const existing = await signUp("existing@example.com")
    const invited = await signUp("invited@example.com")
    const uninvited = await signUp("stranger@example.com")
    expect(new Set([existing.status, invited.status, uninvited.status])).toEqual(new Set([200]))
    expect(shape(uninvited.body)).toEqual(shape(existing.body))
    expect(shape(invited.body, ["image"])).toEqual(shape(existing.body, ["image"]))
  })

  it("leaves no approval behind after an invited sign-up", async () => {
    await signUp("invited@example.com")
    h.db.user.splice(1)
    h.invitationFindFirst.mockResolvedValue(null)
    await signUp("invited@example.com")
    expect(emails()).toEqual(["existing@example.com"])
  })

  it("the user-create hook refuses any create the route handler did not approve", async () => {
    const before = appAuth.options.databaseHooks?.user?.create?.before
    expect(before).toBeTypeOf("function")
    await expect(
      before!({ id: "x", email: "invited@example.com", name: "x", emailVerified: false, createdAt: new Date(), updatedAt: new Date() }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it("looks the invitation up case-insensitively, pending and unexpired only", async () => {
    const now = new Date("2026-12-05T00:00:00Z")
    await hasOpenInvitationForEmail("  Invited@Example.COM ", now)
    expect(h.invitationFindFirst).toHaveBeenCalledWith({
      where: {
        email: { equals: "invited@example.com", mode: "insensitive" },
        status: "pending",
        expiresAt: { gt: now },
      },
      select: { id: true },
    })
  })
})
