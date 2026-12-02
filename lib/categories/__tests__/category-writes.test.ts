import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import {
  GlobalCategoryClashError,
  createScopedCategory,
  deleteScopedCategory,
  mergeCategoryIntoTx,
  promoteCategoryToGlobalTx,
  updateScopedCategory,
} from "@/lib/categories/category-writes"
import { createFakeCategoryDb, seedTables, type FakeTables } from "./fake-category-db"
import type { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"

let tables: FakeTables
let client: typeof prisma
let tx: Prisma.TransactionClient
const facA = { kind: "facility", facilityId: "fac-a" } as const
const admin = { kind: "admin" } as const

beforeEach(() => {
  tables = seedTables()
  const fake = createFakeCategoryDb(tables)
  client = fake as unknown as typeof prisma
  tx = fake as unknown as Prisma.TransactionClient
})

const row = (id: string) => tables.productCategory.find((r) => r.id === id)

describe("createScopedCategory", () => {
  it("a facility user creates a facility-private row", async () => {
    const res = await createScopedCategory(client, facA, { name: "  Cardiac Rhythm  " })
    expect(res).toMatchObject({ name: "Cardiac Rhythm", isGlobal: false, existed: false })
    expect(row(res.id)?.facilityId).toBe("fac-a")
  })

  it("an admin creates a global row", async () => {
    const res = await createScopedCategory(client, admin, { name: "Cardiac Rhythm" })
    expect(res.isGlobal).toBe(true)
    expect(row(res.id)?.facilityId).toBeNull()
  })

  it("returns the caller's existing private row instead of creating a duplicate", async () => {
    const before = tables.productCategory.length
    const res = await createScopedCategory(client, facA, { name: "wound  cares" })
    expect(res).toMatchObject({ id: "a-wound", existed: true })
    expect(tables.productCategory.length).toBe(before)
  })

  it("prefers the caller's own row over a global when both match", async () => {
    const res = await createScopedCategory(client, facA, { name: "SPINE" })
    expect(res.id).toBe("a-spine")
  })

  it("returns the existing global row when the canonical name is already global", async () => {
    const res = await createScopedCategory(client, { kind: "facility", facilityId: "fac-c" }, {
      name: "orthopedic",
    })
    expect(res).toMatchObject({ id: "g-ortho", existed: true, isGlobal: true })
  })

  it("does not dedupe against (or reveal) another facility's private row", async () => {
    const res = await createScopedCategory(client, facA, { name: "Project Falcon Implants" })
    expect(res.existed).toBe(false)
    expect(res.id).not.toBe("b-secret")
    expect(row(res.id)?.facilityId).toBe("fac-a")
  })

  it("an admin dedupes only against globals", async () => {
    const res = await createScopedCategory(client, admin, { name: "Wound Care" })
    expect(res.existed).toBe(false)
    expect(row(res.id)?.facilityId).toBeNull()
  })

  it("validates the trimmed name length", async () => {
    await expect(createScopedCategory(client, facA, { name: "   " })).rejects.toThrow()
    await expect(createScopedCategory(client, facA, { name: "x".repeat(121) })).rejects.toThrow()
  })

  it("only accepts a parent the caller can see", async () => {
    await expect(
      createScopedCategory(client, facA, { name: "Child", parentId: "b-secret" }),
    ).rejects.toThrow(/Parent category not found/)
    const ok = await createScopedCategory(client, facA, { name: "Child", parentId: "g-spine" })
    expect(ok.parentId).toBe("g-spine")
  })

  it("an admin cannot hang a global under a facility-private parent", async () => {
    await expect(
      createScopedCategory(client, admin, { name: "Child", parentId: "a-wound" }),
    ).rejects.toThrow(/Parent category not found/)
  })

  it("returns the winning row when a concurrent create hits the unique index", async () => {
    const original = client.productCategory.findMany
    let first = true
    client.productCategory.findMany = (async (args: Parameters<typeof original>[0]) => {
      if (first) {
        first = false
        const snapshot = await original(args)
        tables.productCategory.push({
          id: "a-race",
          name: "Cardiac",
          description: null,
          parentId: null,
          facilityId: "fac-a",
          createdAt: 99,
        })
        return snapshot
      }
      return original(args)
    }) as typeof original
    const res = await createScopedCategory(client, facA, { name: "cardiac" })
    expect(res).toMatchObject({ id: "a-race", existed: true })
  })
})

describe("updateScopedCategory", () => {
  it("a facility user can rename its own private row", async () => {
    const res = await updateScopedCategory(tx, facA, "a-wound", { name: "Wound Management" })
    expect(res.name).toBe("Wound Management")
  })

  it("a facility user cannot edit a global row", async () => {
    await expect(updateScopedCategory(tx, facA, "g-spine", { name: "X" })).rejects.toThrow(
      /Shared categories are managed by an administrator/,
    )
    expect(row("g-spine")?.name).toBe("Spine")
  })

  it("a facility user cannot edit another facility's row", async () => {
    await expect(updateScopedCategory(tx, facA, "b-secret", { name: "X" })).rejects.toThrow(
      /not found/,
    )
    expect(row("b-secret")?.name).toBe("Project Falcon Implants")
  })

  it("rejects a rename onto a canonical name the caller can already see", async () => {
    await expect(
      updateScopedCategory(tx, facA, "a-wound", { name: "orthopedic" }),
    ).rejects.toThrow(/already exists/)
  })

  it("rejects nesting a category under its own descendant", async () => {
    await updateScopedCategory(tx, facA, "a-spine", { parentId: "a-wound" })
    await expect(
      updateScopedCategory(tx, facA, "a-wound", { parentId: "a-spine" }),
    ).rejects.toThrow(/nested under itself/)
  })

  it("an admin can edit any row", async () => {
    const res = await updateScopedCategory(tx, admin, "b-secret", { description: "edited" })
    expect(res.description).toBe("edited")
  })
})

describe("deleteScopedCategory", () => {
  it("blocks deleting a category that a contract uses", async () => {
    await expect(deleteScopedCategory(tx, facA, "a-wound")).rejects.toThrow(
      /"Wound Care" is used by 1 contract/,
    )
    expect(row("a-wound")).toBeDefined()
  })

  it("deletes an unused own row and re-parents its children", async () => {
    tables.productCategory.push({
      id: "a-child",
      name: "Child",
      description: null,
      parentId: "a-spine",
      facilityId: "fac-a",
      createdAt: 10,
    })
    await deleteScopedCategory(tx, facA, "a-spine")
    expect(row("a-spine")).toBeUndefined()
    expect(row("a-child")?.parentId).toBeNull()
  })

  it("a facility user cannot delete a global row", async () => {
    await expect(deleteScopedCategory(tx, facA, "g-ortho")).rejects.toThrow(/administrator/)
    expect(row("g-ortho")).toBeDefined()
  })

  it("an admin can delete an unused global row", async () => {
    await deleteScopedCategory(tx, admin, "g-ortho")
    expect(row("g-ortho")).toBeUndefined()
  })
})

describe("promoteCategoryToGlobalTx", () => {
  it("makes an unclashing private row global", async () => {
    const res = await promoteCategoryToGlobalTx(tx, "a-wound")
    expect(res.isGlobal).toBe(true)
    expect(row("a-wound")?.facilityId).toBeNull()
  })

  it("fails with the clashing global's id when the canonical name already exists globally", async () => {
    const err = await promoteCategoryToGlobalTx(tx, "a-spine").catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GlobalCategoryClashError)
    expect((err as GlobalCategoryClashError).globalId).toBe("g-spine")
    expect(row("a-spine")?.facilityId).toBe("fac-a")
  })

  it("drops a private parent so a global never points at a private row", async () => {
    tables.productCategory.push({
      id: "a-sub",
      name: "Negative Pressure",
      description: null,
      parentId: "a-wound",
      facilityId: "fac-a",
      createdAt: 11,
    })
    await promoteCategoryToGlobalTx(tx, "a-sub")
    expect(row("a-sub")).toMatchObject({ facilityId: null, parentId: null })
  })
})

describe("mergeCategoryIntoTx", () => {
  it("repoints contracts, links and children to the global, then deletes the source", async () => {
    tables.contract.push({ id: "c-a2", facilityId: "fac-a", productCategoryId: "a-spine" })
    tables.contractProductCategory.push(
      { id: "l-3", contractId: "c-a2", productCategoryId: "a-spine" },
      { id: "l-4", contractId: "c-a2", productCategoryId: "g-spine" },
      { id: "l-5", contractId: "c-a", productCategoryId: "a-spine" },
    )
    tables.productCategory.push({
      id: "a-kid",
      name: "Cervical",
      description: null,
      parentId: "a-spine",
      facilityId: "fac-a",
      createdAt: 12,
    })
    const res = await mergeCategoryIntoTx(tx, "a-spine", "g-spine")
    expect(res.contractsRepointed).toBe(1)
    expect(row("a-spine")).toBeUndefined()
    expect(row("a-kid")?.parentId).toBe("g-spine")
    expect(tables.contract.find((c) => c.id === "c-a2")?.productCategoryId).toBe("g-spine")
    const links = tables.contractProductCategory
      .filter((l) => l.contractId === "c-a2")
      .map((l) => l.productCategoryId)
    expect(links).toEqual(["g-spine"])
    expect(
      tables.contractProductCategory.find((l) => l.id === "l-5")?.productCategoryId,
    ).toBe("g-spine")
  })

  it("refuses to merge into a private category", async () => {
    await expect(mergeCategoryIntoTx(tx, "a-spine", "b-secret")).rejects.toThrow(/shared/)
  })

  it("refuses to merge a category into itself", async () => {
    await expect(mergeCategoryIntoTx(tx, "g-spine", "g-spine")).rejects.toThrow(/different/)
  })
})
