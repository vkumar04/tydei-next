import {
  Prisma,
  type COGMatchStatus,
  type PrismaClient,
} from "@/lib/generated/prisma/client"

type Db = PrismaClient | Prisma.TransactionClient

type DecimalLike = Prisma.Decimal | number | null

export type CogEnrichmentValues = {
  matchStatus: COGMatchStatus
  contractId: string | null
  contractPrice: DecimalLike
  isOnContract: boolean
  savingsAmount: DecimalLike
  variancePercent: DecimalLike
  uomMismatch: boolean
  savingsSuppressedReason: string | null
}

export type CogEnrichmentWrite = CogEnrichmentValues & {
  id: string
  fillCategory: string | null
}

export type CogEnrichmentTable = "cog_record" | "vendor_cog_record"

export const ENRICHMENT_WRITE_CHUNK = 1000

export function toCents(value: DecimalLike | undefined): string | null {
  if (value === null || value === undefined) return null
  return new Prisma.Decimal(
    typeof value === "number" ? value.toPrecision(15) : value,
  )
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    .toFixed(2)
}

export function enrichmentChanged(
  current: Partial<CogEnrichmentValues>,
  target: CogEnrichmentValues,
): boolean {
  return (
    current.matchStatus !== target.matchStatus ||
    current.contractId !== target.contractId ||
    current.isOnContract !== target.isOnContract ||
    current.uomMismatch !== target.uomMismatch ||
    current.savingsSuppressedReason === undefined ||
    current.savingsSuppressedReason !== target.savingsSuppressedReason ||
    current.contractPrice === undefined ||
    current.savingsAmount === undefined ||
    current.variancePercent === undefined ||
    toCents(current.contractPrice) !== toCents(target.contractPrice) ||
    toCents(current.savingsAmount) !== toCents(target.savingsAmount) ||
    toCents(current.variancePercent) !== toCents(target.variancePercent)
  )
}

const TABLE_SQL: Record<CogEnrichmentTable, Prisma.Sql> = {
  cog_record: Prisma.sql`"cog_record"`,
  vendor_cog_record: Prisma.sql`"vendor_cog_record"`,
}

export function enrichmentUpdateSql(
  table: CogEnrichmentTable,
  rows: CogEnrichmentWrite[],
): Prisma.Sql {
  const tuples = rows.map(
    (r) =>
      Prisma.sql`(${r.id}::text, ${r.matchStatus}::text, ${r.contractId}::text, ${toCents(r.contractPrice)}::numeric, ${r.isOnContract}::boolean, ${toCents(r.savingsAmount)}::numeric, ${toCents(r.variancePercent)}::numeric, ${r.uomMismatch}::boolean, ${r.savingsSuppressedReason}::text, ${r.fillCategory}::text)`,
  )
  return Prisma.sql`UPDATE ${TABLE_SQL[table]} AS t SET
    "matchStatus" = v.match_status::"COGMatchStatus",
    "contractId" = v.contract_id,
    "contractPrice" = v.contract_price,
    "isOnContract" = v.is_on_contract,
    "savingsAmount" = v.savings_amount,
    "variancePercent" = v.variance_percent,
    "uomMismatch" = v.uom_mismatch,
    "savingsSuppressedReason" = v.savings_suppressed_reason,
    "category" = COALESCE(v.fill_category, t."category"),
    "updatedAt" = (now() AT TIME ZONE 'UTC')
  FROM (VALUES ${Prisma.join(tuples)}) AS v(id, match_status, contract_id, contract_price, is_on_contract, savings_amount, variance_percent, uom_mismatch, savings_suppressed_reason, fill_category)
  WHERE t."id" = v.id`
}

export async function writeCogEnrichment(
  db: Db,
  table: CogEnrichmentTable,
  rows: CogEnrichmentWrite[],
  chunkSize: number = ENRICHMENT_WRITE_CHUNK,
): Promise<number> {
  const ordered = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  let written = 0
  for (let i = 0; i < ordered.length; i += chunkSize) {
    written += await db.$executeRaw(
      enrichmentUpdateSql(table, ordered.slice(i, i + chunkSize)),
    )
  }
  return written
}
