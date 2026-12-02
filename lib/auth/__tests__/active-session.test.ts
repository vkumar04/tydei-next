import { describe, it, expect, vi, beforeEach } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const { getSession, userFindUnique } = vi.hoisted(() => ({
  getSession: vi.fn(),
  userFindUnique: vi.fn(),
}))

vi.mock("@/lib/auth-server", () => ({
  auth: { api: { getSession: (a: unknown) => getSession(a) } },
}))
vi.mock("@/lib/db", () => ({
  prisma: { user: { findUnique: (a: unknown) => userFindUnique(a) } },
}))

import { getActiveSession } from "@/lib/auth/active-session"

const session = { user: { id: "u-1" } }

beforeEach(() => {
  vi.clearAllMocks()
  getSession.mockResolvedValue(session)
})

describe("getActiveSession", () => {
  it("returns the session for an active user", async () => {
    userFindUnique.mockResolvedValue({ deactivatedAt: null })
    const h = new Headers({ cookie: "x=1" })
    await expect(getActiveSession(h)).resolves.toBe(session)
    expect(getSession).toHaveBeenCalledWith({ headers: h })
    expect(userFindUnique).toHaveBeenCalledWith({
      where: { id: "u-1" },
      select: { deactivatedAt: true },
    })
  })

  it("returns null for a deactivated user whose cookie cache is still valid", async () => {
    userFindUnique.mockResolvedValue({ deactivatedAt: new Date() })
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
