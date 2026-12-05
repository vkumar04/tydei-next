import { beforeEach, describe, expect, it, vi } from "vitest"
import { betterAuth } from "better-auth"
import { memoryAdapter } from "better-auth/adapters/memory"
import { hashPassword } from "better-auth/crypto"

const invitationFindFirst = vi.hoisted(() => vi.fn())
const sendVerificationEmail = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock("@/lib/db", () => ({
  prisma: { invitation: { findFirst: invitationFindFirst } },
}))

import { auth as appAuth } from "@/lib/auth-server"
import { hasOpenInvitationForEmail } from "@/lib/auth/sign-up-gate"

type Row = Record<string, unknown>
let db: { user: Row[]; account: Row[]; session: Row[]; verification: Row[] }

function testAuth() {
  return betterAuth({
    ...appAuth.options,
    baseURL: "http://localhost:3000",
    secret: "test-secret-test-secret-test-secret-0123",
    database: memoryAdapter(db),
    plugins: [],
    rateLimit: { enabled: false },
    emailVerification: { ...appAuth.options.emailVerification, sendVerificationEmail },
    databaseHooks: {
      ...appAuth.options.databaseHooks,
      user: { create: { before: appAuth.options.databaseHooks?.user?.create?.before } },
      session: undefined,
    },
  })
}

async function signUp(email: string) {
  const res = await testAuth().api.signUpEmail({
    body: { name: "Someone", email, password: "correct-horse-battery" },
    asResponse: true,
  })
  const body = (await res.json()) as { token: unknown; user: Record<string, unknown> }
  return { status: res.status, body }
}

function shape(body: { token: unknown; user: Record<string, unknown> }, nullableKeys: string[] = []) {
  return {
    keys: Object.keys(body).sort(),
    token: body.token,
    userKeys: Object.keys(body.user)
      .filter((k) => !nullableKeys.includes(k))
      .sort(),
    emailVerified: body.user.emailVerified,
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  db = {
    user: [
      {
        id: "u-existing",
        name: "Existing",
        email: "existing@example.com",
        emailVerified: true,
        image: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    account: [
      {
        id: "a-existing",
        userId: "u-existing",
        providerId: "credential",
        accountId: "u-existing",
        password: await hashPassword("whatever-password"),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    session: [],
    verification: [],
  }
  invitationFindFirst.mockImplementation(async (args: { where: { email: { equals: string } } }) =>
    args.where.email.equals === "invited@example.com" ? { id: "inv-1" } : null,
  )
})

describe("sign-up is by invitation only, without revealing who exists", () => {
  it("creates no account for an uninvited email and sends no email", async () => {
    const res = await signUp("stranger@example.com")
    expect(res.status).toBe(200)
    expect(db.user.map((u) => u.email)).toEqual(["existing@example.com"])
    expect(sendVerificationEmail).not.toHaveBeenCalled()
  })

  it("creates the account for an email with an open invitation", async () => {
    const res = await signUp("Invited@Example.com")
    expect(res.status).toBe(200)
    expect(db.user.map((u) => u.email).sort()).toEqual(["existing@example.com", "invited@example.com"])
  })

  it("answers existing, invited and uninvited emails with the same status and body shape", async () => {
    const existing = await signUp("existing@example.com")
    const invited = await signUp("invited@example.com")
    const uninvited = await signUp("stranger@example.com")
    expect(new Set([existing.status, invited.status, uninvited.status])).toEqual(new Set([200]))
    expect(shape(uninvited.body)).toEqual(shape(existing.body))
    expect(shape(invited.body, ["image"])).toEqual(shape(existing.body, ["image"]))
  })

  it("looks the invitation up case-insensitively, pending and unexpired only", async () => {
    const now = new Date("2026-12-05T00:00:00Z")
    await hasOpenInvitationForEmail("  Invited@Example.COM ", now)
    expect(invitationFindFirst).toHaveBeenCalledWith({
      where: {
        email: { equals: "invited@example.com", mode: "insensitive" },
        status: "pending",
        expiresAt: { gt: now },
      },
      select: { id: true },
    })
  })
})
