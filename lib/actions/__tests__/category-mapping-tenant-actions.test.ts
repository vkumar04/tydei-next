import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = {
  id: string
  facilityId: string | null
  cogCategory: string
  contractCategory: string | null
  isConfirmed: boolean
  createdAt: Date
}

type Where = {
  id?: string
  facilityId?: string | null
  OR?: Array<{ facilityId: string | null }>
  cogCategory?: { equals: string; mode: "insensitive" }
  contractCategory?: { equals: string; mode: "insensitive" }
}

const { db, auth } = vi.hoisted(() => ({
  db: { rows: [] as Row[], nextId: 1, locks: [] as unknown[][] },
  auth: {
    role: "facility" as "facility" | "admin",
    facilityId: "fac-a",
  },
}))

function matches(where: Where, r: Row): boolean {
  if (where.id !== undefined && r.id !== where.id) return false
  if ("facilityId" in where && r.facilityId !== where.facilityId) return false
  if (where.OR && !where.OR.some((c) => c.facilityId === r.facilityId)) return false
  if (where.cogCategory && r.cogCategory.toLowerCase() !== where.cogCategory.equals.toLowerCase()) return false
  if (
    where.contractCategory &&
    (r.contractCategory ?? "").toLowerCase() !== where.contractCategory.equals.toLowerCase()
  )
    return false
  return true
}

vi.mock("@/lib/db", () => {
  const categoryMapping = {
    findMany: async ({ where }: { where: Where }) => db.rows.filter((r) => matches(where, r)),
    findFirst: async ({ where }: { where: Where }) => db.rows.find((r) => matches(where, r)) ?? null,
    update: async ({ where, data }: { where: Where; data: Partial<Row> }) => {
      const row = db.rows.find((r) => matches(where, r))
      if (!row) throw new Error("P2025")
      Object.assign(row, data)
      return row
    },
    create: async ({ data }: { data: Omit<Row, "id" | "createdAt"> }) => {
      const row = { ...data, id: `m${db.nextId++}`, createdAt: new Date() }
      db.rows.push(row)
      return row
    },
    deleteMany: async ({ where }: { where: Where }) => {
      const before = db.rows.length
      db.rows = db.rows.filter((r) => !matches(where, r))
      return { count: before - db.rows.length }
    },
  }
  const client = {
    categoryMapping,
    auditLog: { create: async () => ({}) },
    $executeRaw: async (_sql: TemplateStringsArray, ...values: unknown[]) => {
      db.locks.push(values)
      return 1
    },
  }
  return {
    prisma: {
      ...client,
      $transaction: async (fn: (tx: typeof client) => Promise<unknown>) => fn(client),
    },
  }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => {
    if (auth.role !== "facility") throw new Error("forbidden")
    return { facility: { id: auth.facilityId }, user: { id: "u-fac" } }
  },
  requireAdmin: async () => {
    if (auth.role !== "admin") throw new Error("forbidden")
    return { user: { id: "u-admin" } }
  },
  requireAuth: async () => ({ user: { id: "u" } }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: async () => ({}) }))
vi.mock("@/lib/auth/principal", () => ({ getPrincipal: async () => null }))
vi.mock("@/lib/contracts/mapped-category-universe", () => ({ mappedCategoryUniverse: async () => [] }))

function seed(): void {
  db.rows = [
    { id: "g1", facilityId: null, cogCategory: "JOINT", contractCategory: "Ortho-Joints", isConfirmed: true, createdAt: new Date() },
    { id: "a1", facilityId: "fac-a", cogCategory: "Hip", contractCategory: null, isConfirmed: false, createdAt: new Date() },
    { id: "b1", facilityId: "fac-b", cogCategory: "Knee", contractCategory: null, isConfirmed: false, createdAt: new Date() },
  ]
  db.nextId = 1
  db.locks = []
}

beforeEach(() => {
  seed()
  auth.role = "facility"
  auth.facilityId = "fac-a"
})

describe("facility category-mapping actions", () => {
  it("getCategoryMappings lists own rows plus read-only globals, never another facility's", async () => {
    const { getCategoryMappings } = await import("@/lib/actions/categories")
    const rows = await getCategoryMappings()
    expect(rows.map((r) => r.id).sort()).toEqual(["a1", "g1"])
    expect(rows.find((r) => r.id === "g1")?.isGlobal).toBe(true)
    expect(rows.find((r) => r.id === "a1")?.isGlobal).toBe(false)
  })

  it("confirmCategoryMapping confirms the caller's own row", async () => {
    const { confirmCategoryMapping } = await import("@/lib/actions/categories")
    await confirmCategoryMapping("a1", "Ortho-Joints")
    expect(db.rows.find((r) => r.id === "a1")).toMatchObject({ contractCategory: "Ortho-Joints", isConfirmed: true })
  })

  it("confirmCategoryMapping refuses another facility's row", async () => {
    const { confirmCategoryMapping } = await import("@/lib/actions/categories")
    await expect(confirmCategoryMapping("b1", "Spine")).rejects.toThrow(/not found/)
    expect(db.rows.find((r) => r.id === "b1")).toMatchObject({ contractCategory: null, isConfirmed: false })
  })

  it("confirmCategoryMapping on a global row writes a facility override and leaves the global untouched", async () => {
    const { confirmCategoryMapping } = await import("@/lib/actions/categories")
    await confirmCategoryMapping("g1", "Spine")
    expect(db.rows.find((r) => r.id === "g1")?.contractCategory).toBe("Ortho-Joints")
    const override = db.rows.find((r) => r.facilityId === "fac-a" && r.cogCategory === "JOINT")
    expect(override).toMatchObject({ contractCategory: "Spine", isConfirmed: true })
    expect(db.rows.some((r) => r.facilityId === "fac-b" && r.cogCategory === "JOINT")).toBe(false)
  })

  it("confirming a facility rule only drops the caller's own inverse rule", async () => {
    db.rows.push(
      { id: "a2", facilityId: "fac-a", cogCategory: "Ortho-Joints", contractCategory: "Hip", isConfirmed: true, createdAt: new Date() },
      { id: "b2", facilityId: "fac-b", cogCategory: "Ortho-Joints", contractCategory: "Hip", isConfirmed: true, createdAt: new Date() },
      { id: "g2", facilityId: null, cogCategory: "Ortho-Joints", contractCategory: "Hip", isConfirmed: true, createdAt: new Date() },
    )
    const { confirmCategoryMapping } = await import("@/lib/actions/categories")
    await confirmCategoryMapping("a1", "Ortho-Joints")
    const ids = db.rows.map((r) => r.id)
    expect(ids).not.toContain("a2")
    expect(ids).toContain("b2")
    expect(ids).toContain("g2")
  })

  it("facility users cannot reach the admin global-mapping actions", async () => {
    const admin = await import("@/lib/actions/admin/category-mappings")
    await expect(admin.adminListGlobalCategoryMappings()).rejects.toThrow(/forbidden/)
    await expect(
      admin.adminUpsertGlobalCategoryMapping({ cogCategory: "Spine", contractCategory: "Ortho-Joints" }),
    ).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/forbidden/) })
    await expect(admin.adminDeleteGlobalCategoryMapping("g1")).resolves.toMatchObject({
      ok: false,
      error: expect.stringMatching(/forbidden/),
    })
    expect(db.rows.map((r) => r.id).sort()).toEqual(["a1", "b1", "g1"])
  })
})

describe("admin global category-mapping actions", () => {
  beforeEach(() => {
    auth.role = "admin"
  })

  it("lists only global rows", async () => {
    const { adminListGlobalCategoryMappings } = await import("@/lib/actions/admin/category-mappings")
    const rows = await adminListGlobalCategoryMappings()
    expect(rows.map((r) => r.id)).toEqual(["g1"])
  })

  it("upserts a global rule without touching facility rows", async () => {
    const { adminUpsertGlobalCategoryMapping } = await import("@/lib/actions/admin/category-mappings")
    await adminUpsertGlobalCategoryMapping({ cogCategory: "joint", contractCategory: "Joint Replacement" })
    await adminUpsertGlobalCategoryMapping({ cogCategory: "Hip", contractCategory: "Ortho-Joints" })
    expect(db.rows.find((r) => r.id === "g1")?.contractCategory).toBe("Joint Replacement")
    const hipGlobal = db.rows.find((r) => r.facilityId === null && r.cogCategory === "Hip")
    expect(hipGlobal).toMatchObject({ contractCategory: "Ortho-Joints", isConfirmed: true })
    expect(db.rows.find((r) => r.id === "a1")).toMatchObject({ contractCategory: null })
  })

  it("refuses a self-mapping and a blank side as returned errors", async () => {
    const { adminUpsertGlobalCategoryMapping } = await import("@/lib/actions/admin/category-mappings")
    await expect(
      adminUpsertGlobalCategoryMapping({ cogCategory: "Spine", contractCategory: " spine " }),
    ).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/mapped to itself/) })
    await expect(
      adminUpsertGlobalCategoryMapping({ cogCategory: "  ", contractCategory: "Spine" }),
    ).resolves.toMatchObject({ ok: false })
    expect(db.rows.map((r) => r.id).sort()).toEqual(["a1", "b1", "g1"])
  })

  it("serialises global upserts on a per-category advisory lock instead of relying on the unique index", async () => {
    const { adminUpsertGlobalCategoryMapping } = await import("@/lib/actions/admin/category-mappings")
    await adminUpsertGlobalCategoryMapping({ cogCategory: "  Hip ", contractCategory: "Ortho-Joints" })
    expect(db.locks).toEqual([["category_mapping:global:hip"]])
    await adminUpsertGlobalCategoryMapping({ cogCategory: "HIP", contractCategory: "Spine" })
    expect(db.rows.filter((r) => r.facilityId === null && r.cogCategory.toLowerCase().trim() === "hip")).toHaveLength(1)
  })

  it("deletes a global rule but never a facility rule", async () => {
    const { adminDeleteGlobalCategoryMapping } = await import("@/lib/actions/admin/category-mappings")
    await expect(adminDeleteGlobalCategoryMapping("a1")).resolves.toMatchObject({
      ok: false,
      error: expect.stringMatching(/not found/),
    })
    await expect(adminDeleteGlobalCategoryMapping("g1")).resolves.toEqual({ ok: true, data: { id: "g1" } })
    expect(db.rows.map((r) => r.id).sort()).toEqual(["a1", "b1"])
  })
})
