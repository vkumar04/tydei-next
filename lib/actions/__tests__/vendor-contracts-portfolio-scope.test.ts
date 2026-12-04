import { describe, it, expect, vi, beforeEach } from "vitest"
import { promises as fs } from "fs"
import path from "path"

const PAGE_ROWS = [
  { id: "c-1", status: "active", totalValue: 1, facility: { id: "f-1", name: "Lighthouse Surgical Center" } },
  { id: "c-2", status: "active", totalValue: 1, facility: { id: "f-1", name: "Lighthouse Surgical Center" } },
]

const DAY = 24 * 60 * 60 * 1000
const lifecycleRow = (
  status: string,
  expiresInDays: number,
  effectiveInDays = -365,
) => ({
  status,
  effectiveDate: new Date(Date.now() + effectiveInDays * DAY),
  expirationDate: new Date(Date.now() + expiresInDays * DAY),
})
const times = (n: number, make: () => ReturnType<typeof lifecycleRow>) =>
  Array.from({ length: n }, make)

const PORTFOLIO_ROWS = [
  ...times(37, () => lifecycleRow("active", 400)),
  ...times(4, () => lifecycleRow("active", 20)),
  ...times(3, () => lifecycleRow("active", -49)),
  ...times(12, () => lifecycleRow("expired", -100)),
  ...times(4, () => lifecycleRow("draft", 400, 30)),
]

const {
  findManyMock,
  lifecycleFindManyMock,
  countMock,
  aggregateMock,
  facilityFindManyMock,
} = vi.hoisted(() => ({
  findManyMock: vi.fn().mockResolvedValue([]),
  lifecycleFindManyMock: vi.fn(),
  countMock: vi.fn().mockResolvedValue(60),
  aggregateMock: vi
    .fn()
    .mockResolvedValue({ _count: { id: 60 }, _sum: { totalValue: 30_000_000 } }),
  facilityFindManyMock: vi.fn().mockResolvedValue([
    { id: "f-1", name: "Lighthouse Surgical Center" },
    { id: "f-2", name: "Lighthouse Community Hospital" },
    { id: "f-3", name: "Harbor Ambulatory" },
  ]),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: (args: { take?: number }) =>
        args?.take === undefined ? lifecycleFindManyMock(args) : findManyMock(args),
      count: countMock,
      aggregate: aggregateMock,
    },
    facility: { findMany: facilityFindManyMock },
    pendingContract: {
      aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { totalValue: null } }),
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn().mockResolvedValue({
    vendor: { id: "ven-1" },
    user: { id: "u-1" },
  }),
}))

import { getVendorContracts } from "@/lib/actions/vendor-contracts"

beforeEach(() => {
  vi.clearAllMocks()
  findManyMock.mockResolvedValue(PAGE_ROWS)
  lifecycleFindManyMock.mockResolvedValue(PORTFOLIO_ROWS)
})

describe("getVendorContracts — portfolio rollup is not the page", () => {
  it("Total Value comes from the server _sum, not a reduce over the page", async () => {
    const res = await getVendorContracts({})
    expect(res.contracts).toHaveLength(2)
    expect(res.portfolio.totalValue).toBe(30_000_000)
  })

  it("Total Contracts comes from the server _count, not contracts.length", async () => {
    const res = await getVendorContracts({})
    expect(res.portfolio.contractCount).toBe(60)
    expect(res.portfolio.contractCount).not.toBe(res.contracts.length)
  })

  it("money is summed over the primary-vendor scope while the count keeps grouped contracts", async () => {
    await getVendorContracts({})
    expect(aggregateMock).toHaveBeenCalledTimes(1)
    const args = aggregateMock.mock.calls[0][0]
    expect(args._sum).toEqual({ totalValue: true })
    expect(args.where).toEqual({ vendorId: "ven-1" })
    const portfolioCount = countMock.mock.calls[1][0].where
    expect(JSON.stringify(portfolioCount)).toContain("additionalVendorIds")
  })

  it("status splits come from ONE scoped query, bucketed by effective lifecycle", async () => {
    const res = await getVendorContracts({})
    expect(lifecycleFindManyMock).toHaveBeenCalledTimes(1)
    expect(res.portfolio.statusCounts).toEqual({
      active: 37,
      expiring: 4,
      expired: 15,
      draft: 4,
      pending: 0,
    })
    expect(res.portfolio.activeCount).toBe(37)
    expect(countMock).toHaveBeenCalledTimes(2)
  })

  it("facilities served is the distinct portfolio list, not the page's facilities", async () => {
    const res = await getVendorContracts({})
    expect(res.portfolio.facilitiesServed).toBe(3)
    expect(res.portfolio.facilities.map((f) => f.id)).toEqual([
      "f-1",
      "f-2",
      "f-3",
    ])
  })

  it("expiring-soon is counted server-side over the whole portfolio", async () => {
    const res = await getVendorContracts({})
    expect(res.portfolio.expiringSoonCount).toBe(4)
    expect(res.portfolio.expiringSoonWindowDays).toBe(90)
    expect(
      JSON.stringify(lifecycleFindManyMock.mock.calls[0][0].where),
    ).toContain("ven-1")
  })

  it("expiring-soon counts in-window `active` and `expiring` contracts, never past-dated or expired ones", async () => {
    lifecycleFindManyMock.mockResolvedValueOnce([
      lifecycleRow("expiring", 10),
      lifecycleRow("active", 25),
      lifecycleRow("active", 45),
      lifecycleRow("active", 91),
      lifecycleRow("expiring", 150),
      lifecycleRow("active", -5),
      lifecycleRow("expired", 10),
    ])
    const res = await getVendorContracts({})
    expect(res.portfolio.expiringSoonCount).toBe(3)
  })

  it("_sum null (vendor with no contracts) coalesces to 0", async () => {
    aggregateMock.mockResolvedValueOnce({
      _count: { id: 0 },
      _sum: { totalValue: null },
    })
    const res = await getVendorContracts({})
    expect(res.portfolio.totalValue).toBe(0)
  })
})

describe("getVendorContracts — portfolio scope vs page scope", () => {
  it("every portfolio query is vendor-scoped (tenant isolation)", async () => {
    await getVendorContracts({ status: "active" })
    for (const call of [
      countMock.mock.calls[1][0].where,
      lifecycleFindManyMock.mock.calls[0][0].where,
      facilityFindManyMock.mock.calls[0][0].where,
    ]) {
      const where = JSON.stringify(call)
      expect(where).toContain("ven-1")
      expect(where).toContain("additionalVendorIds")
    }
    expect(aggregateMock.mock.calls[0][0].where).toEqual({ vendorId: "ven-1" })
  })

  it("the status filter narrows the page but NOT the portfolio rollup", async () => {
    await getVendorContracts({ status: "draft" })
    expect(JSON.stringify(findManyMock.mock.calls[0][0].where)).toContain(
      '"status":"draft"',
    )
    expect(JSON.stringify(aggregateMock.mock.calls[0][0].where)).not.toContain(
      '"status":"draft"',
    )
    expect(
      JSON.stringify(lifecycleFindManyMock.mock.calls[0][0].where),
    ).not.toContain(
      '"status":"draft"',
    )
    expect(
      JSON.stringify(facilityFindManyMock.mock.calls[0][0].where),
    ).not.toContain('"status":"draft"')
  })

  it("the facility filter narrows the page SERVER-side, not the rollup", async () => {
    await getVendorContracts({ facilityId: "f-3", pageSize: 200 })
    expect(JSON.stringify(findManyMock.mock.calls[0][0].where)).toContain(
      '"facilityId":"f-3"',
    )
    expect(JSON.stringify(countMock.mock.calls[0][0].where)).toContain(
      '"facilityId":"f-3"',
    )
    for (const where of [
      aggregateMock.mock.calls[0][0].where,
      lifecycleFindManyMock.mock.calls[0][0].where,
      facilityFindManyMock.mock.calls[0][0].where,
    ]) {
      expect(JSON.stringify(where)).not.toContain("f-3")
    }
  })

  it("the `all` facility sentinel does not narrow anything", async () => {
    await getVendorContracts({ facilityId: "all" })
    expect(JSON.stringify(findManyMock.mock.calls[0][0].where)).not.toContain(
      "facilityId",
    )
  })

  it("the search filter narrows the page but NOT the portfolio rollup", async () => {
    await getVendorContracts({ search: "stryker" })
    expect(JSON.stringify(findManyMock.mock.calls[0][0].where)).toContain(
      "stryker",
    )
    expect(JSON.stringify(aggregateMock.mock.calls[0][0].where)).not.toContain(
      "stryker",
    )
  })
})

describe("getVendorContracts — list rows carry list fields only", () => {
  it("the page query selects no free text and only the displayed money field", async () => {
    await getVendorContracts({})
    const select = findManyMock.mock.calls[0][0].select as Record<string, unknown>
    expect(select).toBeDefined()
    expect(findManyMock.mock.calls[0][0].include).toBeUndefined()
    for (const field of [
      "description",
      "notes",
      "annualValue",
      "gpoAffiliation",
      "complianceRate",
      "currentMarketShare",
      "marketShareCommitment",
      "marketShareCommitmentByCategory",
      "terms",
      "rebates",
      "documents",
    ]) {
      expect(select).not.toHaveProperty(field)
    }
  })

  it("non-primary rows drop money and free text even if the driver returns extra columns", async () => {
    findManyMock.mockResolvedValueOnce([
      {
        ...PAGE_ROWS[0],
        id: "c-own",
        vendorId: "ven-1",
        totalValue: 500,
        description: "own text",
        notes: "own notes",
      },
      {
        ...PAGE_ROWS[1],
        id: "c-grp",
        vendorId: "ven-primary",
        totalValue: 900,
        description: "primary text",
        notes: "primary notes",
        annualValue: 300,
      },
    ])
    const res = await getVendorContracts({})
    const rows = res.contracts as unknown as Record<string, unknown>[]
    const grp = rows.find((r) => r.id === "c-grp")
    expect(grp).toMatchObject({ totalValue: null, financialsRestricted: true })
    for (const r of rows) {
      expect(r).not.toHaveProperty("description")
      expect(r).not.toHaveProperty("notes")
      expect(r).not.toHaveProperty("annualValue")
    }
    expect(rows.find((r) => r.id === "c-own")).toMatchObject({
      totalValue: 500,
      financialsRestricted: false,
    })
  })
})

describe("getVendorContracts — the page cap is reported, never silent", () => {
  it("defaults to 20 rows and reports hasMore when the page truncates", async () => {
    const res = await getVendorContracts({})
    expect(findManyMock.mock.calls[0][0].take).toBe(20)
    expect(res.pageSize).toBe(20)
    expect(res.total).toBe(60)
    expect(res.hasMore).toBe(true)
  })

  it("hasMore is false once the page covers the matching set", async () => {
    findManyMock.mockResolvedValueOnce(
      Array.from({ length: 60 }, (_, i) => ({ ...PAGE_ROWS[0], id: `c-${i}` })),
    )
    const res = await getVendorContracts({ pageSize: 200 })
    expect(res.hasMore).toBe(false)
  })

  it("honours a caller-supplied pageSize but clamps it", async () => {
    await getVendorContracts({ pageSize: 200 })
    expect(findManyMock.mock.calls[0][0].take).toBe(200)

    findManyMock.mockClear()
    const res = await getVendorContracts({ pageSize: 100_000 })
    expect(findManyMock.mock.calls[0][0].take).toBe(500)
    expect(res.pageSize).toBe(500)

    findManyMock.mockClear()
    await getVendorContracts({ pageSize: 0 })
    expect(findManyMock.mock.calls[0][0].take).toBe(1)
  })

  it("skip follows the clamped page size", async () => {
    await getVendorContracts({ page: 3, pageSize: 50 })
    expect(findManyMock.mock.calls[0][0].skip).toBe(100)
  })
})

describe("vendor-contract-list.tsx reads the rollup, not the page", () => {
  const componentPath = path.resolve(
    __dirname,
    "../../..",
    "components/vendor/contracts/vendor-contract-list.tsx",
  )

  it("hero money and counts are read from `portfolio`", async () => {
    const src = await fs.readFile(componentPath, "utf8")
    expect(src).toContain("portfolio?.totalValue")
    expect(src).toContain("portfolio?.contractCount")
    expect(src).toContain("portfolio?.activeCount")
    expect(src).toContain("portfolio?.expiringSoonCount")
    expect(src).not.toContain("allContracts")
  })

  it("the facility filter is built from the portfolio's facility list", async () => {
    const src = await fs.readFile(componentPath, "utf8")
    expect(src).toContain("portfolio?.facilities")
  })

  it("hands the chosen facility to the server instead of filtering a page", async () => {
    const src = await fs.readFile(componentPath, "utf8")
    expect(src).toContain("facilityId: facilityFilter")
  })

  it("the hero waits for BOTH populations before rendering a total", async () => {
    const src = await fs.readFile(componentPath, "utf8")
    expect(src).not.toContain("isLoading={isLoading && !portfolio}")
    expect(src).toContain("isLoading={isLoading}")
  })

  it("asks for more than the 20-row default and labels the cap", async () => {
    const src = await fs.readFile(componentPath, "utf8")
    expect(src).toContain("pageSize: CONTRACT_LIST_PAGE_SIZE")
    expect(src).toContain("data?.hasMore")
  })
})
