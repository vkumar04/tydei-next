import { describe, it, expect, vi, beforeEach } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const { getSession, userFindUnique, memberFindFirst } = vi.hoisted(() => ({
  getSession: vi.fn(),
  userFindUnique: vi.fn(),
  memberFindFirst: vi.fn(),
}))

vi.mock("@/lib/auth-server", () => ({
  auth: { api: { getSession: (a: unknown) => getSession(a) } },
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    user: { findUnique: (a: unknown) => userFindUnique(a) },
    member: { findFirst: (a: unknown) => memberFindFirst(a) },
  },
}))

import { getActiveSession } from "@/lib/auth/active-session"

const session = { user: { id: "u-1" } }

function org(facility: string | null, vendor: string | null = null) {
  return {
    organization: {
      facility: facility ? { status: facility } : null,
      vendor: vendor ? { status: vendor } : null,
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  getSession.mockResolvedValue(session)
  memberFindFirst.mockResolvedValue(org("active"))
})

describe("getActiveSession", () => {
  it("returns the session for an active user", async () => {
    userFindUnique.mockResolvedValue({ role: "facility", deactivatedAt: null })
    const h = new Headers({ cookie: "x=1" })
    await expect(getActiveSession(h)).resolves.toBe(session)
    expect(getSession).toHaveBeenCalledWith({ headers: h })
    expect(userFindUnique).toHaveBeenCalledWith({
      where: { id: "u-1" },
      select: { role: true, deactivatedAt: true },
    })
    expect(memberFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "u-1" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    )
  })

  it("returns null for a deactivated user whose cookie cache is still valid", async () => {
    userFindUnique.mockResolvedValue({ role: "facility", deactivatedAt: new Date() })
    await expect(getActiveSession(new Headers())).resolves.toBeNull()
  })

  it("returns null for a deleted user", async () => {
    userFindUnique.mockResolvedValue(null)
    await expect(getActiveSession(new Headers())).resolves.toBeNull()
  })

  it("returns null without a DB read when there is no session", async () => {
    getSession.mockResolvedValue(null)
    await expect(getActiveSession(new Headers())).resolves.toBeNull()
    expect(userFindUnique).not.toHaveBeenCalled()
    expect(memberFindFirst).not.toHaveBeenCalled()
  })

  it.each(["inactive", "pending", "billing_suspended"])(
    "returns null when the primary facility is %s",
    async (status) => {
      userFindUnique.mockResolvedValue({ role: "facility", deactivatedAt: null })
      memberFindFirst.mockResolvedValue(org(status))
      await expect(getActiveSession(new Headers())).resolves.toBeNull()
    },
  )

  it("returns null when the primary vendor is inactive", async () => {
    userFindUnique.mockResolvedValue({ role: "vendor", deactivatedAt: null })
    memberFindFirst.mockResolvedValue(org(null, "inactive"))
    await expect(getActiveSession(new Headers())).resolves.toBeNull()
  })

  it("keeps a platform admin whose primary org is inactive", async () => {
    userFindUnique.mockResolvedValue({ role: "admin", deactivatedAt: null })
    memberFindFirst.mockResolvedValue(org("inactive"))
    await expect(getActiveSession(new Headers())).resolves.toBe(session)
  })

  it("keeps a user with no membership", async () => {
    userFindUnique.mockResolvedValue({ role: "facility", deactivatedAt: null })
    memberFindFirst.mockResolvedValue(null)
    await expect(getActiveSession(new Headers())).resolves.toBe(session)
  })
})

const ROOT = join(import.meta.dirname, "..", "..", "..")
const SCAN = ["app", "lib/actions", "lib/api"]
const SKIP = new Set(["__tests__", "node_modules", ".next", "generated"])
const ALLOWED_PREFIXES = ["app/api/auth/", "app/api/webhooks/", "app/api/cron/"]

function* walk(dir: string): Generator<string> {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    if (SKIP.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) yield* walk(full)
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) yield full
  }
}

describe("session reads go through getActiveSession", () => {
  it("no route handler, page or action calls auth.api.getSession directly", () => {
    const offenders: string[] = []
    for (const dir of SCAN) {
      for (const file of walk(join(ROOT, dir))) {
        const rel = relative(ROOT, file)
        if (ALLOWED_PREFIXES.some((p) => rel.startsWith(p))) continue
        if (/auth\.api\.getSession\s*\(/.test(readFileSync(file, "utf8"))) {
          offenders.push(rel)
        }
      }
    }
    expect(
      offenders,
      `These files call auth.api.getSession directly. better-auth's cookie cache keeps a deactivated or deleted user signed in for up to 5 minutes; use getActiveSession (lib/auth/active-session.ts) or requireAuth/getPrincipal instead.\n${offenders.join("\n")}`,
    ).toEqual([])
  })
})
