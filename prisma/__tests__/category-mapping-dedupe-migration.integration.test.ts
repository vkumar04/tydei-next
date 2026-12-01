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
  "20261203091000_category_mapping_facility_scope",
  "migration.sql",
)

d("category_mapping facility-scope migration dedupe (real DB)", () => {
  it("keeps the confirmed, then mapped, then newest row per normalized category", async () => {
    const schema = `it_catmap_${Date.now()}`
    const statements = readFileSync(MIGRATION, "utf8")
      .split(/;\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    try {
      const survivors = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`)
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`)
        await tx.$executeRawUnsafe(`CREATE TABLE facility (id text PRIMARY KEY)`)
        await tx.$executeRawUnsafe(
          `CREATE TABLE category_mapping (
             id text PRIMARY KEY,
             "cogCategory" text NOT NULL,
             "contractCategory" text,
             "similarityScore" numeric(5,2),
             "isConfirmed" boolean NOT NULL DEFAULT false,
             "createdAt" timestamp NOT NULL DEFAULT now()
           )`,
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO category_mapping (id, "cogCategory", "contractCategory", "isConfirmed", "createdAt") VALUES
             ('a1', 'Ortho', 'Ortho-Joints', true, '2026-01-01'),
             ('a2', 'ortho ', 'Spine', false, '2026-06-01'),
             ('a3', ' ORTHO', NULL, false, '2026-07-01'),
             ('b1', 'Spine', NULL, false, '2026-07-01'),
             ('b2', 'spine', 'Spine', false, '2026-01-01'),
             ('c1', 'Gloves', 'Gloves', true, '2026-01-01'),
             ('c2', 'gloves', 'Gloves-2', true, '2026-03-01'),
             ('c3', 'GLOVES', NULL, true, '2026-09-01'),
             ('d1', 'Same', 'X', false, '2026-01-01'),
             ('d2', 'same', 'Y', false, '2026-01-01'),
             ('e1', 'Solo', NULL, false, '2026-01-01')`,
        )
        for (const sql of statements) await tx.$executeRawUnsafe(sql)
        return tx.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM category_mapping ORDER BY id`)
      })
      expect(survivors.map((r) => r.id)).toEqual(["a1", "b2", "c2", "d2", "e1"])
    } finally {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    }
  })
})
