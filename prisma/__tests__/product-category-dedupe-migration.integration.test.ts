import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { prisma } from "@/lib/db"

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

const MIGRATION = join(
  import.meta.dirname,
  "..",
  "migrations",
  "20261204090000_product_category_facility_scope",
  "migration.sql",
)

const SQL = readFileSync(MIGRATION, "utf8")

d("product_category facility-scope migration dedupe (real DB)", () => {
  it("merges case/whitespace duplicates into the oldest row and repoints references", async () => {
    const schema = `it_prodcat_${Date.now()}`
    const statements = SQL.split(/;\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    try {
      const out = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`)
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`)
        await tx.$executeRawUnsafe(`CREATE TABLE facility (id text PRIMARY KEY)`)
        await tx.$executeRawUnsafe(
          `CREATE TABLE product_category (
             id text PRIMARY KEY,
             name text NOT NULL,
             description text,
             "parentId" text REFERENCES product_category(id),
             "createdAt" timestamp NOT NULL DEFAULT now()
           )`,
        )
        await tx.$executeRawUnsafe(
          `CREATE TABLE contract (id text PRIMARY KEY, "productCategoryId" text REFERENCES product_category(id))`,
        )
        await tx.$executeRawUnsafe(
          `CREATE TABLE contract_product_category (
             id text PRIMARY KEY,
             "contractId" text NOT NULL REFERENCES contract(id),
             "productCategoryId" text NOT NULL REFERENCES product_category(id) ON DELETE CASCADE,
             UNIQUE ("contractId", "productCategoryId")
           )`,
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO product_category (id, name, "parentId", "createdAt") VALUES
             ('s1', 'Spine', NULL, '2026-01-01'),
             ('s2', 'spine ', NULL, '2026-02-01'),
             ('s3', ' SPINE', NULL, '2026-03-01'),
             ('o1', 'Ortho', 's2', '2026-01-01'),
             ('o2', 'ortho', NULL, '2026-04-01'),
             ('k1', 'Cervical', 's3', '2026-01-01'),
             ('u1', 'Unique', NULL, '2026-01-01')`,
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO contract (id, "productCategoryId") VALUES ('c1', 's2'), ('c2', 's3'), ('c3', 'u1'), ('c4', NULL)`,
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO contract_product_category (id, "contractId", "productCategoryId") VALUES
             ('l1', 'c1', 's1'), ('l2', 'c1', 's2'),
             ('l3', 'c2', 's2'), ('l4', 'c2', 's3'),
             ('l5', 'c3', 'o2'), ('l6', 'c4', 'u1')`,
        )
        for (const sql of statements) await tx.$executeRawUnsafe(sql)
        const categories = await tx.$queryRawUnsafe<{ id: string; parentId: string | null }[]>(
          `SELECT id, "parentId" FROM product_category ORDER BY id`,
        )
        const contracts = await tx.$queryRawUnsafe<{ id: string; productCategoryId: string | null }[]>(
          `SELECT id, "productCategoryId" FROM contract ORDER BY id`,
        )
        const links = await tx.$queryRawUnsafe<{ contractId: string; productCategoryId: string }[]>(
          `SELECT "contractId", "productCategoryId" FROM contract_product_category ORDER BY "contractId", "productCategoryId"`,
        )
        let duplicateRejected = false
        await tx.$executeRawUnsafe(`SAVEPOINT dup`)
        try {
          await tx.$executeRawUnsafe(`INSERT INTO product_category (id, name) VALUES ('x1', ' spine')`)
        } catch {
          duplicateRejected = true
          await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT dup`)
        }
        await tx.$executeRawUnsafe(`INSERT INTO facility (id) VALUES ('fac-a')`)
        await tx.$executeRawUnsafe(
          `INSERT INTO product_category (id, name, "facilityId") VALUES ('p1', 'Spine', 'fac-a')`,
        )
        return { categories, contracts, links, duplicateRejected }
      })
      expect(out.categories).toEqual([
        { id: "k1", parentId: "s1" },
        { id: "o1", parentId: "s1" },
        { id: "s1", parentId: null },
        { id: "u1", parentId: null },
      ])
      expect(out.contracts).toEqual([
        { id: "c1", productCategoryId: "s1" },
        { id: "c2", productCategoryId: "s1" },
        { id: "c3", productCategoryId: "u1" },
        { id: "c4", productCategoryId: null },
      ])
      expect(out.links).toEqual([
        { contractId: "c1", productCategoryId: "s1" },
        { contractId: "c2", productCategoryId: "s1" },
        { contractId: "c3", productCategoryId: "o1" },
        { contractId: "c4", productCategoryId: "u1" },
      ])
      expect(out.duplicateRejected).toBe(true)
    } finally {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    }
  })
})
