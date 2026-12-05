import { describe, it, expect, vi, beforeEach } from "vitest"

const { requireAdmin, findMany, groupBy } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  findMany: vi.fn(),
  groupBy: vi.fn(),
}))

vi.mock("@/lib/actions/auth", () => ({ requireAdmin }))
vi.mock("@/lib/db", () => ({ prisma: { auditLog: { findMany, groupBy } } }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { adminGetAuditLogFacets, adminListAuditLog } from "@/lib/actions/admin/audit-log"
import {
  AUDIT_LOG_MAX_PAGE_SIZE,
  adminAuditLogQuerySchema,
  auditLogWhere,
  auditMetadataSections,
} from "@/lib/admin/audit-log-query"

function row(i: number) {
  return {
    id: `a${i}`,
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, i)),
    action: "contract.updated",
    entityType: "contract",
    entityId: `c${i}`,
    metadata: { before: { name: "A" }, after: { name: "B" } },
    user: { id: "u1", name: "Admin", email: "admin@example.com" },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } })
})

describe("adminListAuditLog", () => {
  it("is admin-only", async () => {
    requireAdmin.mockRejectedValue(new Error("forbidden"))
    expect(await adminListAuditLog({})).toMatchObject({ ok: false, error: "forbidden" })
    await expect(adminGetAuditLogFacets()).rejects.toThrow(/forbidden/)
    expect(findMany).not.toHaveBeenCalled()
    expect(groupBy).not.toHaveBeenCalled()
  })

  it("caps the page size and fetches one extra row to find the next cursor", async () => {
    findMany.mockResolvedValue(Array.from({ length: AUDIT_LOG_MAX_PAGE_SIZE + 1 }, (_, i) => row(i)))
    const res = await adminListAuditLog({ pageSize: 10_000 })
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      take: AUDIT_LOG_MAX_PAGE_SIZE + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.rows).toHaveLength(AUDIT_LOG_MAX_PAGE_SIZE)
    expect(res.data.nextCursor).toBe(`a${AUDIT_LOG_MAX_PAGE_SIZE - 1}`)
  })

  it("continues after the cursor and reports no next page at the end", async () => {
    findMany.mockResolvedValue([row(1), row(2)])
    const res = await adminListAuditLog({ cursor: "a0", pageSize: 5 })
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({ cursor: { id: "a0" }, skip: 1, take: 6 })
    expect(res).toMatchObject({ ok: true, data: { nextCursor: null } })
  })

  it("selects the actor's identity only, never the full user row", async () => {
    findMany.mockResolvedValue([])
    await adminListAuditLog({})
    expect(findMany.mock.calls[0]?.[0].select.user).toEqual({
      select: { id: true, name: true, email: true },
    })
  })

  it("lists each entity type once, whichever spelling the rows used", async () => {
    groupBy.mockResolvedValue([
      { entityType: "cogRecord" },
      { entityType: "cog_record" },
      { entityType: "contractDocument" },
      { entityType: "contract_document" },
      { entityType: "contract" },
    ])
    expect(await adminGetAuditLogFacets()).toEqual({
      entityTypes: ["cog_record", "contract", "contract_document"],
    })
  })

  it("lists entity types for the filter", async () => {
    groupBy.mockResolvedValue([{ entityType: "contract" }, { entityType: "facility" }])
    expect(await adminGetAuditLogFacets()).toEqual({ entityTypes: ["contract", "facility"] })
  })
})

describe("auditLogWhere", () => {
  const parse = (v: Record<string, unknown>) => adminAuditLogQuerySchema.parse(v)

  it("is empty with no filters and blank strings are ignored", () => {
    expect(auditLogWhere(parse({}))).toEqual({})
    expect(auditLogWhere(parse({ action: "  ", actor: "" }))).toEqual({})
  })

  it("builds action, entity type, actor, facility and inclusive date filters", () => {
    const where = auditLogWhere(
      parse({
        action: "contract.",
        entityType: "contract",
        actor: "jane",
        facilityId: "fac-1",
        from: "2026-12-01",
        to: "2026-12-05",
      }),
    )
    expect(where).toEqual({
      AND: [
        { action: { contains: "contract.", mode: "insensitive" } },
        { entityType: { in: ["contract"] } },
        {
          user: {
            OR: [
              { email: { contains: "jane", mode: "insensitive" } },
              { name: { contains: "jane", mode: "insensitive" } },
            ],
          },
        },
        {
          OR: [
            { metadata: { path: ["facilityId"], equals: "fac-1" } },
            { entityType: "facility", entityId: "fac-1" },
          ],
        },
        {
          createdAt: {
            gte: new Date("2026-12-01T00:00:00Z"),
            lt: new Date("2026-12-06T00:00:00Z"),
          },
        },
      ],
    })
  })

  it("matches both spellings of a deduped entity type", () => {
    expect(auditLogWhere(parse({ entityType: "cog_record" }))).toEqual({
      AND: [{ entityType: { in: ["cog_record", "cogRecord"] } }],
    })
  })

  it("escapes LIKE wildcards in text filters", () => {
    const where = auditLogWhere(parse({ action: "100%_x" }))
    expect(where).toEqual({ AND: [{ action: { contains: "100\\%\\_x", mode: "insensitive" } }] })
  })

  it("rejects malformed dates", () => {
    expect(() => parse({ from: "12/01/2026" })).toThrow()
  })
})

describe("auditMetadataSections", () => {
  it("splits before / after from the rest", () => {
    expect(auditMetadataSections({ before: 1, after: 2, source: "admin" })).toEqual({
      before: 1,
      after: 2,
      rest: { source: "admin" },
    })
    expect(auditMetadataSections({ name: "x" })).toEqual({
      before: undefined,
      after: undefined,
      rest: { name: "x" },
    })
    expect(auditMetadataSections(null)).toEqual({ before: undefined, after: undefined, rest: null })
  })
})
