"use server"

import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { requireAuth, requireAdmin, requireVendor } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { z } from "zod"
import { serialize } from "@/lib/serialize"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { raiseStatementTimeout } from "@/lib/db-statement-timeout"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

const benchmarkFiltersSchema = z.object({
  category: z.string().optional(),
  search: z.string().optional(),
  page: z.number().default(1),
  pageSize: z.number().default(25),
})

const DECIMAL_12_2_MAX = 9_999_999_999.99
const PG_INT_MAX = 2_147_483_647
const money = () => z.number().min(-DECIMAL_12_2_MAX).max(DECIMAL_12_2_MAX)
const count = () => z.number().int().min(0).max(PG_INT_MAX)

const createBenchmarkSchema = z.object({
  vendorId: z.string().optional(),
  vendorItemNo: z.string().min(1),
  description: z.string().optional(),
  category: z.string().optional(),
  nationalAvgPrice: money().optional(),
  percentile25: money().optional(),
  percentile50: money().optional(),
  percentile75: money().optional(),
  minPrice: money().optional(),
  maxPrice: money().optional(),
  currentPrice: money().optional(),
  annualUnits: count().optional(),
  sampleSize: count().optional(),
  dataDate: z
    .union([z.string(), z.date()])
    .optional()
    .transform((v) => {
      if (v == null) return undefined
      const d = v instanceof Date ? v : new Date(v)
      return Number.isNaN(d.getTime()) ? undefined : d
    }),
  source: z.string().default("national_benchmark"),
})

type BenchmarkFilters = z.infer<typeof benchmarkFiltersSchema>
type CreateBenchmarkInput = z.input<typeof createBenchmarkSchema>

export type VendorBenchmarkImportInput = Omit<
  CreateBenchmarkInput,
  "vendorId" | "source"
>

export async function getBenchmarks(input: BenchmarkFilters) {
  const session = await requireAuth()
  const filters = benchmarkFiltersSchema.parse(input)

  const callerVendorId = await callerVendorIdOrNull(session.user.id)
  const tenantScope = {
    OR: [
      { vendorId: null },
      ...(callerVendorId ? [{ vendorId: callerVendorId }] : []),
    ],
  }

  const searchClause = filters.search
    ? {
        OR: [
          { description: insensitiveContains(filters.search) },
          { vendorItemNo: insensitiveContains(filters.search) },
        ],
      }
    : undefined

  const where = {
    AND: [
      tenantScope,
      ...(filters.category ? [{ category: filters.category }] : []),
      ...(searchClause ? [searchClause] : []),
    ],
  }

  const [benchmarks, total] = await Promise.all([
    prisma.productBenchmark.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
    }),
    prisma.productBenchmark.count({ where }),
  ])

  return serialize({ benchmarks, total, page: filters.page, pageSize: filters.pageSize })
}

export async function getBenchmark(id: string) {
  const session = await requireAuth()
  const callerVendorId = await callerVendorIdOrNull(session.user.id)
  const benchmark = await prisma.productBenchmark.findFirstOrThrow({
    where: {
      id,
      OR: [
        { vendorId: null },
        ...(callerVendorId ? [{ vendorId: callerVendorId }] : []),
      ],
    },
  })
  return serialize(benchmark)
}

async function callerVendorIdOrNull(userId: string): Promise<string | null> {
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(userId),
    select: { organization: { select: { vendor: { select: { id: true } } } } },
  })
  return member?.organization?.vendor?.id ?? null
}

export async function createBenchmark(input: CreateBenchmarkInput) {
  await requireAdmin()
  const data = createBenchmarkSchema.parse(input)
  const benchmark = await prisma.productBenchmark.create({ data })
  return serialize(benchmark)
}

export async function updateBenchmark(
  id: string,
  input: Partial<CreateBenchmarkInput>
) {
  await requireAdmin()
  const data = createBenchmarkSchema.partial().parse(input)
  const benchmark = await prisma.productBenchmark.update({ where: { id }, data })
  return serialize(benchmark)
}

export async function deleteBenchmark(id: string) {
  await requireAdmin()
  const benchmark = await prisma.productBenchmark.delete({ where: { id } })
  return serialize(benchmark)
}

export async function bulkImportBenchmarks(items: CreateBenchmarkInput[]) {
  await requireAdmin()
  const validated = items.map((item) => createBenchmarkSchema.parse(item))
  const result = await prisma.productBenchmark.createMany({ data: validated, skipDuplicates: true })
  return serialize(result)
}

const VENDOR_BENCHMARK_BATCH_SIZE = 500
const VENDOR_UPLOAD_SOURCE = "vendor_upload"

export async function importVendorBenchmarks(
  items: VendorBenchmarkImportInput[],
) {
  const { vendor } = await requireVendor()
  await requireCanMutate()
  try {
    if (items.length === 0) return serialize({ inserted: 0, replaced: 0 })

    const validated = items.map((item) =>
      createBenchmarkSchema.parse({
        ...item,
        vendorId: vendor.id,
        source: VENDOR_UPLOAD_SOURCE,
      }),
    )

    const bySku = new Map<string, (typeof validated)[number]>()
    for (const row of validated) {
      const key = normalizeSku(row.vendorItemNo)
      if (key) bySku.set(key, row)
    }
    const deduped = [...bySku.values()]
    const incomingSkus = new Set(bySku.keys())

    const existing = await prisma.productBenchmark.findMany({
      where: { vendorId: vendor.id, source: VENDOR_UPLOAD_SOURCE },
      select: { id: true, vendorItemNo: true },
    })
    const staleIds = existing
      .filter((r) => incomingSkus.has(normalizeSku(r.vendorItemNo)))
      .map((r) => r.id)

    const inserted = await prisma.$transaction(
      async (tx) => {
        await raiseStatementTimeout(tx)
        if (staleIds.length > 0) {
          await tx.productBenchmark.deleteMany({
            where: { id: { in: staleIds }, vendorId: vendor.id },
          })
        }
        let count = 0
        for (let i = 0; i < deduped.length; i += VENDOR_BENCHMARK_BATCH_SIZE) {
          const chunk = deduped.slice(i, i + VENDOR_BENCHMARK_BATCH_SIZE)
          const result = await tx.productBenchmark.createMany({ data: chunk })
          count += result.count
        }
        return count
      },
      { maxWait: 10_000, timeout: 120_000 },
    )

    return serialize({ inserted, replaced: staleIds.length })
  } catch (err) {
    console.error("[importVendorBenchmarks]", err, { vendorId: vendor.id })
    if (err instanceof z.ZodError) {
      const first = err.issues[0]
      throw new Error(
        `Benchmark import rejected an invalid row: ${first?.path.join(".")}: ${first?.message}`,
      )
    }
    throw new Error(
      `Benchmark import failed: ${err instanceof Error ? err.message : "unknown error"}`,
    )
  }
}
