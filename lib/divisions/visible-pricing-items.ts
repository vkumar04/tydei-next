import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import type { PricingFile } from "@/lib/generated/prisma/client"
import { contractDivisionVisibleSql } from "@/lib/actions/contracts-vendor-auth"

export interface VisiblePricingFileFilter {
  vendorId: string
  divisionIds: string[] | undefined
  facilityId?: string
  query?: string
  limit: number
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

export const SKU_WHITESPACE_PATTERN =
  "[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+"

const SKU_WHITESPACE_SQL = Prisma.raw(`'${SKU_WHITESPACE_PATTERN}'`)

function skuKeySql(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`lower(regexp_replace(${column}, ${SKU_WHITESPACE_SQL}, '', 'g'))`
}

export async function findVisiblePricingFiles(
  filter: VisiblePricingFileFilter,
): Promise<PricingFile[]> {
  const { vendorId, divisionIds, facilityId, query, limit } = filter
  if (facilityId !== undefined && typeof facilityId !== "string") return []
  if (query !== undefined && typeof query !== "string") return []
  const take = Math.max(0, Math.trunc(limit))
  if (take === 0) return []

  if (divisionIds === undefined) {
    const conditions: Prisma.PricingFileWhereInput[] = [{ vendorId }]
    if (facilityId) conditions.push({ facilityId })
    if (query) {
      conditions.push({
        OR: [
          { productDescription: { contains: query, mode: "insensitive" } },
          { vendorItemNo: { contains: query, mode: "insensitive" } },
        ],
      })
    }
    return prisma.pricingFile.findMany({
      where: { AND: conditions },
      take,
      orderBy: [{ productDescription: "asc" }, { id: "asc" }],
    })
  }

  const visible = contractDivisionVisibleSql("c", vendorId, divisionIds)
  const pricedKey = skuKeySql(Prisma.sql`cp."vendorItemNo"`)
  const fileKey = skuKeySql(Prisma.sql`pf."vendorItemNo"`)
  const facilityFilter = facilityId
    ? Prisma.sql`AND pf."facilityId" = ${facilityId}`
    : Prisma.empty
  const pattern = query ? `%${escapeLike(query)}%` : null
  const searchFilter = pattern
    ? Prisma.sql`AND (pf."productDescription" ILIKE ${pattern} OR pf."vendorItemNo" ILIKE ${pattern})`
    : Prisma.empty

  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH priced AS (
      SELECT ${pricedKey} AS sku_key, bool_or(${visible}) AS visible
      FROM contract_pricing cp
      JOIN contract c ON c.id = cp."contractId"
      WHERE c."vendorId" = ${vendorId} OR ${vendorId} = ANY(c."additionalVendorIds")
      GROUP BY 1
    )
    SELECT pf.id
    FROM pricing_file pf
    LEFT JOIN priced p ON p.sku_key = ${fileKey}
    WHERE pf."vendorId" = ${vendorId}
      ${facilityFilter}
      ${searchFilter}
      AND (p.sku_key IS NULL OR p.visible)
    ORDER BY pf."productDescription" ASC, pf.id ASC
    LIMIT ${take}
  `
  if (rows.length === 0) return []

  const order = new Map(rows.map((r, i) => [r.id, i]))
  const files = await prisma.pricingFile.findMany({
    where: { id: { in: rows.map((r) => r.id) } },
  })
  return files.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}
