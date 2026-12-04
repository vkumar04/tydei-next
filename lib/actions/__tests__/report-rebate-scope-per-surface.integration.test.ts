import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const facilityRef = { id: "", name: "" }
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    user: { id: "test-user" },
    facility: facilityRef,
  })),
}))
vi.mock("@/lib/actions/facility-assignment", () => ({
  getCallerFacilityIds: vi.fn(async () => [facilityRef.id]),
}))

import { prisma } from "@/lib/db"
import { getReportData } from "@/lib/actions/reports"
import { getReportsOverview } from "@/lib/actions/reports/overview"
import { getRebateBreakdownByType } from "@/lib/actions/reports/by-rebate-type"
import { REPORT_CONTRACT_TYPES } from "@/lib/reports/report-contract-scope"

let hasDb = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL)
if (hasDb) {
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    hasDb = false
  }
}

const tag = `rrsp-${Date.now()}`
const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
const RANGE = { dateFrom: "2025-01-01", dateTo: "2025-12-31" }

const created = { facilities: [] as string[], vendors: [] as string[], contracts: [] as string[] }

async function contract(input: {
  name: string
  facilityId: string
  vendorId: string
  contractType: "usage" | "capital"
  status: "active" | "draft"
}) {
  const c = await prisma.contract.create({
    data: {
      name: `${tag} ${input.name}`,
      contractNumber: `${tag}-${input.name}`,
      vendorId: input.vendorId,
      facilityId: input.facilityId,
      contractType: input.contractType,
      status: input.status,
      effectiveDate: d("2024-01-01"),
      expirationDate: d("2028-01-01"),
      totalValue: 0,
      annualValue: 0,
    },
  })
  created.contracts.push(c.id)
  return c
}

async function rebate(input: {
  contractId: string
  facilityId: string
  end: string
  earned: number
  collected?: number
  collectedOn?: string
}) {
  await prisma.rebate.create({
    data: {
      contractId: input.contractId,
      facilityId: input.facilityId,
      payPeriodStart: d(`${input.end.slice(0, 7)}-01`),
      payPeriodEnd: d(input.end),
      rebateEarned: input.earned,
      rebateCollected: input.collected ?? 0,
      collectionDate: input.collectedOn ? d(input.collectedOn) : null,
      notes: "manual entry",
    },
  })
}

describe.skipIf(!hasDb)("report rebate scope per surface (pre-Dec-1 scopes, draft rebates excluded)", () => {
  beforeAll(async () => {
    const caller = await prisma.facility.create({ data: { name: `${tag} caller` } })
    const other = await prisma.facility.create({ data: { name: `${tag} other` } })
    const vendor = await prisma.vendor.create({ data: { name: `${tag} vendor` } })
    created.facilities.push(caller.id, other.id)
    created.vendors.push(vendor.id)
    facilityRef.id = caller.id
    facilityRef.name = caller.name

    const usage = await contract({ name: "usage", facilityId: caller.id, vendorId: vendor.id, contractType: "usage", status: "active" })
    await rebate({ contractId: usage.id, facilityId: caller.id, end: "2025-03-31", earned: 1_000, collected: 400, collectedOn: "2025-04-15" })
    await rebate({ contractId: usage.id, facilityId: caller.id, end: "2025-06-30", earned: 250 })
    await rebate({ contractId: usage.id, facilityId: caller.id, end: "2024-12-31", earned: 7_000, collected: 7_000, collectedOn: "2025-02-01" })

    const capital = await contract({ name: "capital", facilityId: caller.id, vendorId: vendor.id, contractType: "capital", status: "active" })
    await rebate({ contractId: capital.id, facilityId: caller.id, end: "2025-09-30", earned: 300, collected: 300, collectedOn: "2025-10-05" })

    const shared = await contract({ name: "shared", facilityId: other.id, vendorId: vendor.id, contractType: "usage", status: "active" })
    await prisma.contractFacility.create({ data: { contractId: shared.id, facilityId: caller.id } })
    await rebate({ contractId: shared.id, facilityId: other.id, end: "2025-03-31", earned: 5_000 })
    await rebate({ contractId: shared.id, facilityId: caller.id, end: "2025-03-31", earned: 700 })

    const draft = await contract({ name: "draft", facilityId: caller.id, vendorId: vendor.id, contractType: "usage", status: "draft" })
    await rebate({ contractId: draft.id, facilityId: caller.id, end: "2025-05-31", earned: 9_000 })
  }, 60_000)

  afterAll(async () => {
    if (!hasDb) return
    await prisma.rebate.deleteMany({ where: { contractId: { in: created.contracts } } })
    await prisma.contractFacility.deleteMany({ where: { contractId: { in: created.contracts } } })
    await prisma.contract.deleteMany({ where: { id: { in: created.contracts } } })
    await prisma.vendor.deleteMany({ where: { id: { in: created.vendors } } })
    await prisma.facility.deleteMany({ where: { id: { in: created.facilities } } })
  })

  it("each surface keeps its own scope: tabs own contracts in range, Overview the facility's rebate rows in range, By Rebate Type lifetime over owned and shared contracts", async () => {
    const tabs = await Promise.all(
      REPORT_CONTRACT_TYPES.map((reportType) => getReportData({ reportType, ...RANGE })),
    )
    const tabRows = tabs.flatMap((t) => t.contracts)
    const tabEarned = tabRows.reduce((s, r) => s + r.rebateEarnedCanonical, 0)
    const tabCollected = tabRows.reduce((s, r) => s + r.rebateCollectedCanonical, 0)

    const overview = await getReportsOverview({
      dateFrom: d(RANGE.dateFrom),
      dateTo: d(RANGE.dateTo),
    })

    const byType = await getRebateBreakdownByType()
    const byTypeEarned = byType.reduce((s, b) => s + b.earned, 0)
    const byTypeCollected = byType.reduce((s, b) => s + b.collected, 0)

    expect(tabEarned).toBeCloseTo(1_550, 2)
    expect(tabCollected).toBeCloseTo(700, 2)
    expect(overview.stats.totalRebates).toBeCloseTo(1_550 + 700, 2)
    expect(byTypeEarned).toBeCloseTo(8_250 + 300 + 5_000 + 700, 2)
    expect(byTypeCollected).toBeCloseTo(400 + 7_000 + 300, 2)
  }, 120_000)

  it("Overview counts every contract the facility owns or shares, drafts included; their rebates stay out", async () => {
    const overview = await getReportsOverview({
      dateFrom: d(RANGE.dateFrom),
      dateTo: d(RANGE.dateTo),
    })
    expect(overview.stats.totalContracts).toBe(4)
    const lifecycle = overview.lifecycle
    expect(lifecycle.active + lifecycle.expiring + lifecycle.expired + lifecycle.other).toBe(4)
    expect(overview.stats.totalRebates).toBeLessThan(9_000)
  }, 60_000)

  it("clamps a range that ends in the future to today on the range surfaces; By Rebate Type counts every row, open periods included", async () => {
    const now = new Date()
    const pastEnd = new Date(now.getTime() - 3 * 86_400_000).toISOString().slice(0, 10)
    const futureEnd = new Date(now.getTime() + 20 * 86_400_000).toISOString().slice(0, 10)
    const usage = await prisma.contract.findFirstOrThrow({
      where: { id: { in: created.contracts }, name: `${tag} usage` },
      select: { id: true },
    })
    await rebate({ contractId: usage.id, facilityId: facilityRef.id, end: pastEnd, earned: 40, collected: 15, collectedOn: pastEnd })
    await rebate({ contractId: usage.id, facilityId: facilityRef.id, end: futureEnd, earned: 6_000 })

    const range = { dateFrom: "2025-01-01", dateTo: new Date(now.getTime() + 60 * 86_400_000).toISOString().slice(0, 10) }
    const tabs = await Promise.all(
      REPORT_CONTRACT_TYPES.map((reportType) => getReportData({ reportType, ...range })),
    )
    const tabEarned = tabs.flatMap((t) => t.contracts).reduce((s, r) => s + r.rebateEarnedCanonical, 0)
    const overview = await getReportsOverview({
      dateFrom: d(range.dateFrom),
      dateTo: d(range.dateTo),
    })
    const byType = await getRebateBreakdownByType()
    const byTypeEarned = byType.reduce((s, b) => s + b.earned, 0)

    expect(tabEarned).toBeCloseTo(1_590, 2)
    expect(overview.stats.totalRebates).toBeCloseTo(1_590 + 700, 2)
    expect(byTypeEarned).toBeCloseTo(14_250 + 40 + 6_000, 2)
  }, 120_000)

  it("keeps each surface's scope under a vendor filter", async () => {
    const vendorId = created.vendors[0]
    const overview = await getReportsOverview({
      dateFrom: d(RANGE.dateFrom),
      dateTo: d(RANGE.dateTo),
      vendorId,
    })
    const byType = await getRebateBreakdownByType({ vendorId })
    const byTypeEarned = byType.reduce((s, b) => s + b.earned, 0)
    expect(byTypeEarned).toBeCloseTo(20_290, 2)
    expect(overview.stats.totalRebates).toBeCloseTo(2_250, 2)
  }, 60_000)
})
