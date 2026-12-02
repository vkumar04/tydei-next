import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { PrismaClient } from "@/lib/generated/prisma/client"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import {
  setupTestDb,
  teardownTestDb,
} from "@/tests/setup/postgres-testcontainer"
import { mapBenchmarkRows } from "@/app/vendor/prospective/sections/benchmark-file-reader"
import { seedConstructFromBenchmark } from "@/app/vendor/prospective/sections/construct-seed"

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let pool: Pool | undefined

const HEADERS = [
  "Construct",
  "TRL 12 Units",
  "National ASP",
  "Hard Floor",
  "Current Pricing",
  "TRG",
  "5% admin fee removed",
  "Dual 80w/ 50%ZB",
  "Dual 80 W/ 90% ZB",
]

const WORKBOOK_ROWS = [
  ["Cemented Knee", "240", "3300", "2850", "3800", "2900", "2755", "2617", "2480"],
  ["Cemented knee with top Poly", "180", "3600", "3300", "4000", "3000", "2850", "2708", "2565"],
  ["Cemented with revision poly", "60", "3750", "3350", "4300", "3000", "2858", "2708", "2565"],
  ["Press fit knee", "95", "4200", "3915", "4400", "3400", "3240", "3080", "2907"],
]

function rowsFor(headers: string[], data: string[][]): Record<string, string>[] {
  return data.map((vals) => {
    const row: Record<string, string> = {}
    headers.forEach((h, i) => {
      row[h] = vals[i] ?? ""
    })
    return row
  })
}

function toBenchmarkRow(b: {
  vendorItemNo: string
  description: string | null
  nationalAvgPrice: unknown
  percentile25: unknown
  percentile50: unknown
  minPrice: unknown
  currentPrice: unknown
  annualUnits: number | null
}) {
  return {
    productName: b.description ?? b.vendorItemNo,
    itemNumber: b.vendorItemNo,
    nationalAvgPrice: Number(b.nationalAvgPrice ?? 0),
    percentile25: Number(b.percentile25 ?? 0),
    percentile50: Number(b.percentile50 ?? 0),
    minPrice: Number(b.minPrice ?? 0),
    currentPrice: Number(b.currentPrice ?? 0),
    annualUnits: Number(b.annualUnits ?? 0),
  }
}

d("benchmark currentPrice / annualUnits round trip (real Postgres)", () => {
  beforeAll(async () => {
    ctx = await setupTestDb()
    pool = new Pool({ connectionString: ctx.databaseUrl })
    const adapter = new PrismaPg(pool)
    prisma = new PrismaClient({ adapter })
  }, 90_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    await pool?.end()
    if (ctx) await teardownTestDb(ctx)
  })

  it("survives parse → store → read → seed with the values the vendor typed", async () => {
    const vendor = await prisma.vendor.create({
      data: { name: "Round Trip Ortho", status: "active" },
    })
    const parsed = mapBenchmarkRows(HEADERS, rowsFor(HEADERS, WORKBOOK_ROWS))
    expect(parsed.items).toHaveLength(4)

    await prisma.productBenchmark.createMany({
      data: parsed.items.map((it) => ({
        ...it,
        dataDate: it.dataDate ? new Date(it.dataDate) : undefined,
        vendorId: vendor.id,
        source: "vendor_upload",
      })),
    })

    const stored = await prisma.productBenchmark.findMany({
      where: { vendorId: vendor.id },
      orderBy: { vendorItemNo: "asc" },
    })
    expect(stored).toHaveLength(4)

    const knee = stored.find((b) => b.vendorItemNo === "Cemented Knee")!
    const row = toBenchmarkRow(knee)
    expect(row.currentPrice).toBe(3800)
    expect(row.annualUnits).toBe(240)
    expect(row.nationalAvgPrice).toBe(3300)
    expect(row.minPrice).toBe(2850)

    expect(seedConstructFromBenchmark(row)).toEqual({
      current: "3800",
      floor: "2850",
      target: "3300",
      annualVolume: "240",
    })
  })

  it("stores cents exactly — a Decimal read as a float would drift", async () => {
    const vendor = await prisma.vendor.create({
      data: { name: "Cents Ortho", status: "active" },
    })
    await prisma.productBenchmark.create({
      data: {
        vendorItemNo: "CENTS-1",
        vendorId: vendor.id,
        source: "vendor_upload",
        currentPrice: 3800.57,
        nationalAvgPrice: 3300.05,
        annualUnits: 1,
      },
    })
    const stored = await prisma.productBenchmark.findFirstOrThrow({
      where: { vendorItemNo: "CENTS-1" },
    })
    expect(Number(stored.currentPrice)).toBe(3800.57)
    expect(Number(stored.nationalAvgPrice)).toBe(3300.05)
  })

  it("REJECTS an out-of-range units value — which is why the reader bounds them", async () => {
    const vendor = await prisma.vendor.create({
      data: { name: "Overflow Ortho", status: "active" },
    })
    await expect(
      prisma.productBenchmark.create({
        data: {
          vendorItemNo: "OVERFLOW-1",
          vendorId: vendor.id,
          source: "vendor_upload",
          annualUnits: 3_900_000_000,
        },
      }),
    ).rejects.toThrow()

    const headers = ["Item Number", "National Avg Price", "Units"]
    const { items, outOfRange } = mapBenchmarkRows(
      headers,
      rowsFor(headers, [["OVERFLOW-1", "3300", "3900000000"]]),
    )
    expect(outOfRange).toBe(1)
    const safe = await prisma.productBenchmark.create({
      data: {
        ...items[0]!,
        dataDate: undefined,
        vendorId: vendor.id,
        source: "vendor_upload",
      },
    })
    expect(safe.annualUnits).toBeNull()
    expect(Number(safe.nationalAvgPrice)).toBe(3300)
  })

  it("leaves the columns NULL for a market-only file, and the cells blank", async () => {
    const vendor = await prisma.vendor.create({
      data: { name: "Market Only Ortho", status: "active" },
    })
    const headers = ["Item Number", "National Avg Price", "P25"]
    const { items } = mapBenchmarkRows(
      headers,
      rowsFor(headers, [["MKT-1", "3300", "3100"]]),
    )
    const stored = await prisma.productBenchmark.create({
      data: {
        ...items[0]!,
        dataDate: undefined,
        vendorId: vendor.id,
        source: "vendor_upload",
      },
    })
    expect(stored.currentPrice).toBeNull()
    expect(stored.annualUnits).toBeNull()

    const seeded = seedConstructFromBenchmark(toBenchmarkRow(stored))
    expect(seeded.current).toBe("")
    expect(seeded.annualVolume).toBe("")
    expect(seeded.floor).toBe("3100")
    expect(seeded.target).toBe("3300")
  })
})
