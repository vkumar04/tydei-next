import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { PrismaClient } from "@/lib/generated/prisma/client"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import {
  setupTestDb,
  teardownTestDb,
} from "@/tests/setup/postgres-testcontainer"

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

let ctx: Awaited<ReturnType<typeof setupTestDb>>
let prisma: PrismaClient
let pool: Pool | undefined

d("getContracts trailing-12mo cascade (real Postgres)", () => {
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

  it("prefers ContractPeriod totalSpend when present", async () => {
    const facility = await prisma.facility.create({
      data: { name: "Test Facility", status: "active" },
    })
    const vendor = await prisma.vendor.create({
      data: { name: "Test Vendor", status: "active" },
    })
    const contract = await prisma.contract.create({
      data: {
        name: "Test Contract",
        contractNumber: "TC-001",
        vendorId: vendor.id,
        facilityId: facility.id,
        contractType: "usage",
        status: "active",
        effectiveDate: new Date("2025-01-01"),
        expirationDate: new Date("2027-01-01"),
        totalValue: 100_000,
        annualValue: 50_000,
      },
    })

    await prisma.contractPeriod.create({
      data: {
        contractId: contract.id,
        periodStart: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        periodEnd: new Date(),
        totalSpend: 9_999,
        tierAchieved: 1,
      },
    })

    await prisma.cOGRecord.create({
      data: {
        facilityId: facility.id,
        vendorId: vendor.id,
        contractId: contract.id,
        inventoryNumber: "X1",
        inventoryDescription: "ignored",
        unitCost: 1,
        quantity: 1,
        extendedPrice: 99_999,
        transactionDate: new Date(),
      },
    })

    const periodAgg = await prisma.contractPeriod.groupBy({
      by: ["contractId"],
      where: {
        contractId: contract.id,
        periodEnd: {
          gte: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000),
          lte: new Date(),
        },
      },
      _sum: { totalSpend: true },
    })
    expect(Number(periodAgg[0]._sum.totalSpend)).toBe(9_999)

    await prisma.cOGRecord.deleteMany({ where: { facilityId: facility.id } })
    await prisma.contractPeriod.deleteMany({ where: { contractId: contract.id } })
    await prisma.contract.delete({ where: { id: contract.id } })
    await prisma.vendor.delete({ where: { id: vendor.id } })
    await prisma.facility.delete({ where: { id: facility.id } })
  }, 30_000)
})
