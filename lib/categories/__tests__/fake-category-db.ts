type Row = Record<string, unknown> & { id: string }
type Where = Record<string, unknown>

export interface FakeTables {
  productCategory: Row[]
  contract: Row[]
  contractProductCategory: Row[]
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)
}

function matchesValue(actual: unknown, cond: unknown): boolean {
  if (!isPlainObject(cond)) return actual === cond
  if ("equals" in cond) {
    const expected = cond.equals
    if (cond.mode === "insensitive" && typeof actual === "string" && typeof expected === "string") {
      return actual.toLowerCase() === expected.replace(/\\([\\%_])/g, "$1").toLowerCase()
    }
    return actual === expected
  }
  if ("in" in cond) return Array.isArray(cond.in) && cond.in.includes(actual)
  if ("not" in cond) return !matchesValue(actual, cond.not)
  return false
}

export function createFakeCategoryDb(tables: FakeTables) {
  let seq = 0
  const matches = (row: Row, where: Where | undefined): boolean => {
    if (!where) return true
    return Object.entries(where).every(([key, cond]) => {
      if (key === "AND") return (cond as Where[]).every((w) => matches(row, w))
      if (key === "OR") return (cond as Where[]).some((w) => matches(row, w))
      if (key === "contractCategories" && isPlainObject(cond) && isPlainObject(cond.some)) {
        const some = cond.some
        return tables.contractProductCategory.some(
          (l) => l.contractId === row.id && matches(l, some),
        )
      }
      if (key === "contract" && isPlainObject(cond)) {
        const parent = tables.contract.find((c) => c.id === row.contractId)
        return !!parent && matches(parent, cond)
      }
      return matchesValue(row[key], cond)
    })
  }

  const assertUnique = (row: Row, ignoreId?: string) => {
    const key = (r: Row) => `${r.facilityId ?? "<null>"}|${String(r.name).trim().toLowerCase()}`
    const clash = tables.productCategory.find((r) => r.id !== ignoreId && r.id !== row.id && key(r) === key(row))
    if (clash) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" })
  }

  const model = (table: keyof FakeTables) => ({
    findMany: async (args?: { where?: Where; orderBy?: unknown }) =>
      tables[table]
        .filter((r) => matches(r, args?.where))
        .sort((a, b) =>
          table === "productCategory" ? Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0) : 0,
        )
        .map((r) => ({ ...r })),
    findFirst: async (args?: { where?: Where }) => {
      const r = tables[table].find((x) => matches(x, args?.where))
      return r ? { ...r } : null
    },
    count: async (args?: { where?: Where }) =>
      tables[table].filter((r) => matches(r, args?.where)).length,
    create: async (args: { data: Record<string, unknown> }) => {
      const row: Row = {
        id: `${table}-new-${++seq}`,
        description: null,
        parentId: null,
        facilityId: null,
        createdAt: 1_000_000 + seq,
        ...args.data,
      }
      if (table === "productCategory") assertUnique(row)
      tables[table].push(row)
      return { ...row }
    },
    update: async (args: { where: Where; data: Record<string, unknown> }) => {
      const r = tables[table].find((x) => matches(x, args.where))
      if (!r) throw Object.assign(new Error("Record not found"), { code: "P2025" })
      const next = { ...r, ...args.data }
      if (table === "productCategory") assertUnique(next, r.id)
      Object.assign(r, args.data)
      return { ...r }
    },
    updateMany: async (args: { where: Where; data: Record<string, unknown> }) => {
      const hit = tables[table].filter((x) => matches(x, args.where))
      for (const r of hit) Object.assign(r, args.data)
      return { count: hit.length }
    },
    delete: async (args: { where: Where }) => {
      const idx = tables[table].findIndex((x) => matches(x, args.where))
      if (idx < 0) throw Object.assign(new Error("Record not found"), { code: "P2025" })
      const [r] = tables[table].splice(idx, 1)
      return r
    },
    deleteMany: async (args: { where: Where }) => {
      const keep = tables[table].filter((x) => !matches(x, args.where))
      const count = tables[table].length - keep.length
      tables[table].splice(0, tables[table].length, ...keep)
      return { count }
    },
  })

  const client = {
    productCategory: model("productCategory"),
    contract: model("contract"),
    contractProductCategory: model("contractProductCategory"),
  }
  return {
    ...client,
    $transaction: async <T,>(fn: (tx: typeof client) => Promise<T>): Promise<T> => fn(client),
  }
}

export type FakeCategoryDb = ReturnType<typeof createFakeCategoryDb>

export function seedTables(): FakeTables {
  return {
    productCategory: [
      { id: "g-spine", name: "Spine", description: null, parentId: null, facilityId: null, createdAt: 1 },
      { id: "g-ortho", name: "Orthopedics", description: null, parentId: null, facilityId: null, createdAt: 2 },
      { id: "a-spine", name: "Spine", description: null, parentId: null, facilityId: "fac-a", createdAt: 3 },
      { id: "a-wound", name: "Wound Care", description: null, parentId: null, facilityId: "fac-a", createdAt: 4 },
      { id: "b-secret", name: "Project Falcon Implants", description: "B only", parentId: null, facilityId: "fac-b", createdAt: 5 },
    ],
    contract: [
      { id: "c-a", facilityId: "fac-a", productCategoryId: "a-wound" },
      { id: "c-b", facilityId: "fac-b", productCategoryId: "b-secret" },
    ],
    contractProductCategory: [
      { id: "l-1", contractId: "c-a", productCategoryId: "a-wound" },
      { id: "l-2", contractId: "c-b", productCategoryId: "b-secret" },
    ],
  }
}
