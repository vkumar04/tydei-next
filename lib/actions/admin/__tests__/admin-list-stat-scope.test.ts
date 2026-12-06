import { describe, expect, it, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const vendorFindMany = vi.fn()
const vendorGroupBy = vi.fn()
const vendorCount = vi.fn()
const contractCount = vi.fn()
const facilityFindMany = vi.fn()
const facilityGroupBy = vi.fn()
const facilityCount = vi.fn()
const memberCount = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: {
    vendor: {
      findMany: (a: unknown) => vendorFindMany(a),
      groupBy: (a: unknown) => vendorGroupBy(a),
      count: (a: unknown) => vendorCount(a),
    },
    contract: { count: (a: unknown) => contractCount(a) },
    facility: {
      findMany: (a: unknown) => facilityFindMany(a),
      groupBy: (a: unknown) => facilityGroupBy(a),
      count: (a: unknown) => facilityCount(a),
    },
    member: { count: (a: unknown) => memberCount(a) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireAdmin: vi.fn().mockResolvedValue({}) }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { adminGetVendors } from "@/lib/actions/admin/vendors"
import { adminGetFacilities } from "@/lib/actions/admin/facilities"

const PAGE_ROWS = 20
const PAGE_CONTRACTS = PAGE_ROWS * 3
const PAGE_VENDOR_USERS = PAGE_ROWS * 2

const SERVER = {
  activeVendors: 199,
  activeOnboarded: 2,
  inactiveVendors: 2,
  inactiveOnboarded: 1,
  vendorUsers: 412,
  vendorContracts: 1284,
  activeFacilities: 180,
  inactiveFacilities: 21,
  users: 640,
  facilityContracts: 977,
}
const VENDOR_CATALOG = SERVER.activeVendors + SERVER.inactiveVendors
const FACILITY_CATALOG = SERVER.activeFacilities + SERVER.inactiveFacilities
const SEARCH_MATCHES = 1

function vendorPage() {
  return Array.from({ length: PAGE_ROWS }, (_, i) => ({
    id: `v-${i}`,
    name: `Vendor ${String(i).padStart(3, "0")}`,
    code: null,
    organizationId: null,
    contactName: i % 2 === 0 ? "A Rep" : null,
    contactEmail: null,
    status: "active",
    tier: "standard",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    _count: { contracts: 3, divisions: 5 },
    organization: { _count: { members: 2 } },
  }))
}

function facilityPage() {
  return Array.from({ length: PAGE_ROWS }, (_, i) => ({
    id: `f-${i}`,
    name: `Facility ${String(i).padStart(3, "0")}`,
    type: "hospital",
    organizationId: `org-${i}`,
    city: "Boston",
    state: "MA",
    beds: 100,
    status: "active",
    healthSystem: { name: "Lighthouse Health" },
    organization: { _count: { members: 2 } },
    _count: { contracts: 3 },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vendorFindMany.mockResolvedValue(vendorPage())
  vendorGroupBy.mockResolvedValue([
    {
      status: "active",
      _count: { _all: SERVER.activeVendors, organizationId: SERVER.activeOnboarded },
    },
    {
      status: "inactive",
      _count: {
        _all: SERVER.inactiveVendors,
        organizationId: SERVER.inactiveOnboarded,
      },
    },
  ])
  vendorCount.mockResolvedValue(SEARCH_MATCHES)
  contractCount.mockResolvedValue(SERVER.vendorContracts)
  facilityFindMany.mockResolvedValue(facilityPage())
  facilityGroupBy.mockResolvedValue([
    { status: "active", _count: SERVER.activeFacilities },
    { status: "inactive", _count: SERVER.inactiveFacilities },
  ])
  facilityCount.mockResolvedValue(SEARCH_MATCHES)
  memberCount.mockResolvedValue(SERVER.users)
})

describe("adminGetVendors — stat scope", () => {
  beforeEach(() => {
    memberCount.mockResolvedValue(SERVER.vendorUsers)
  })

  it("returns tenant-wide totals, never the page's sums", async () => {
    const res = await adminGetVendors({})

    expect(res.vendors).toHaveLength(PAGE_ROWS)
    expect(res.catalogTotal).toBe(VENDOR_CATALOG)
    expect(res.total).toBe(VENDOR_CATALOG)
    expect(res.userTotal, "Vendor Users was summed over the page").toBe(SERVER.vendorUsers)
    expect(res.userTotal).not.toBe(PAGE_VENDOR_USERS)
    expect(res.contractTotal, "Total Contracts was summed over the page").toBe(
      SERVER.vendorContracts,
    )
    expect(res.contractTotal).not.toBe(PAGE_CONTRACTS)
  })

  it("counts a vendor's users as its organization members, not its divisions", async () => {
    const res = await adminGetVendors({})
    expect(res.vendors[0].userCount).toBe(2)
    expect(res.vendors[0].divisionCount).toBe(5)
    expect(vendorFindMany.mock.calls[0][0].include.organization).toEqual({
      include: { _count: { select: { members: true } } },
    })
  })

  it("counts as Onboarded exactly what the Status column badges Onboarded", async () => {
    const res = await adminGetVendors({})
    expect(res.onboardedTotal).toBe(SERVER.activeOnboarded)
    expect(res.onboardedTotal).not.toBe(
      SERVER.activeOnboarded + SERVER.inactiveOnboarded,
    )
  })

  it("keeps every card out of the search, and only the page range in it", async () => {
    const res = await adminGetVendors({ search: "stryker" })

    expect(res.total, "the page range's denominator follows the search").toBe(
      SEARCH_MATCHES,
    )
    expect(res.catalogTotal, "“Total Vendors” must not follow the search").toBe(
      VENDOR_CATALOG,
    )
    expect(res.onboardedTotal).toBe(SERVER.activeOnboarded)
    expect(res.userTotal).toBe(SERVER.vendorUsers)
    expect(res.contractTotal).toBe(SERVER.vendorContracts)
    for (const stat of [res.catalogTotal, res.userTotal, res.contractTotal]) {
      expect(stat).not.toBe(SEARCH_MATCHES)
    }
  })

  it("aims each query at the scope its number claims", async () => {
    await adminGetVendors({ search: "st", status: "active" })
    const listWhere = vendorFindMany.mock.calls[0][0].where
    const scopeWhere = { status: "active" }

    expect(listWhere).toEqual({
      name: { contains: "st", mode: "insensitive" },
      status: "active",
    })
    expect(vendorGroupBy.mock.calls[0][0].where).toEqual(scopeWhere)
    expect(vendorCount.mock.calls[0][0].where).toEqual(listWhere)
    expect(memberCount.mock.calls[0][0].where).toEqual({
      organization: { vendor: { is: scopeWhere, isNot: null } },
    })
    expect(contractCount.mock.calls[0][0].where).toEqual({
      vendor: { is: scopeWhere },
    })
  })

  it("never lets a total escape the status filter and count the whole table", async () => {
    await adminGetVendors({ status: "active" })
    for (const spy of [memberCount, contractCount]) {
      expect(spy.mock.calls[0][0].where).not.toEqual({})
      expect(spy.mock.calls[0][0]).toHaveProperty("where")
    }
    expect(vendorGroupBy.mock.calls[0][0].where).toEqual({ status: "active" })
  })

  it("uses one groupBy for both vendor-level cards", async () => {
    await adminGetVendors({})
    expect(vendorGroupBy).toHaveBeenCalledTimes(1)
    expect(vendorGroupBy.mock.calls[0][0]).toMatchObject({
      by: ["status"],
      _count: { _all: true, organizationId: true },
    })
    expect(
      vendorCount,
      "an unsearched page needs no second count",
    ).not.toHaveBeenCalled()
  })

  it("spends its one extra round trip on the search, not on the stats", async () => {
    await adminGetVendors({ search: "stryker" })
    expect(vendorGroupBy).toHaveBeenCalledTimes(1)
    expect(vendorCount).toHaveBeenCalledTimes(1)
    expect(memberCount).toHaveBeenCalledTimes(1)
    expect(contractCount).toHaveBeenCalledTimes(1)
  })

  it("counts users and contracts once, not once per row", async () => {
    await adminGetVendors({})
    expect(memberCount).toHaveBeenCalledTimes(1)
    expect(contractCount).toHaveBeenCalledTimes(1)
  })

  it("still routes through the vendor filter when nothing is filtered", async () => {
    await adminGetVendors({})
    expect(memberCount.mock.calls[0][0]).toEqual({
      where: { organization: { vendor: { is: {}, isNot: null } } },
    })
    expect(contractCount.mock.calls[0][0]).toEqual({ where: { vendor: { is: {} } } })
  })

  it("reports zeros rather than crashing when the catalog is empty", async () => {
    vendorFindMany.mockResolvedValue([])
    vendorGroupBy.mockResolvedValue([])
    memberCount.mockResolvedValue(0)
    contractCount.mockResolvedValue(0)
    const res = await adminGetVendors({})
    expect(res.catalogTotal).toBe(0)
    expect(res.total).toBe(0)
    expect(res.onboardedTotal).toBe(0)
    expect(res.pageCount).toBe(1)
  })

  it("still pages the list itself", async () => {
    await adminGetVendors({ page: 3, pageSize: 20 })
    expect(vendorFindMany.mock.calls[0][0]).toMatchObject({ skip: 40, take: 20 })
    expect(vendorGroupBy.mock.calls[0][0]).not.toHaveProperty("take")
    expect(vendorGroupBy.mock.calls[0][0]).not.toHaveProperty("skip")
  })

  it("clamps a page past the end instead of stranding the operator", async () => {
    const res = await adminGetVendors({ page: 40 })
    expect(res.pageCount).toBe(Math.ceil(VENDOR_CATALOG / 20))
    expect(res.page).toBe(res.pageCount)
    expect(vendorFindMany.mock.calls[0][0].skip).toBe((res.pageCount - 1) * 20)
  })
})

describe("adminGetFacilities — stat scope", () => {
  it("returns tenant-wide totals, never the page's sums", async () => {
    contractCount.mockResolvedValue(SERVER.facilityContracts)
    const res = await adminGetFacilities({})

    expect(res.facilities).toHaveLength(PAGE_ROWS)
    expect(res.catalogTotal).toBe(FACILITY_CATALOG)
    expect(res.total).toBe(FACILITY_CATALOG)
    expect(res.activeTotal, "Active was filtered over the page").toBe(
      SERVER.activeFacilities,
    )
    expect(res.activeTotal).not.toBe(PAGE_ROWS)
    expect(res.userTotal, "Total Users was summed over the page").toBe(SERVER.users)
    expect(res.userTotal).not.toBe(PAGE_ROWS * 2)
    expect(res.contractTotal, "Total Contracts was summed over the page").toBe(
      SERVER.facilityContracts,
    )
    expect(res.contractTotal).not.toBe(PAGE_CONTRACTS)
  })

  it("keeps every card out of the search, and only the page range in it", async () => {
    contractCount.mockResolvedValue(SERVER.facilityContracts)
    const res = await adminGetFacilities({ search: "lighthouse" })

    expect(res.total).toBe(SEARCH_MATCHES)
    expect(res.catalogTotal, "“Total Facilities” must not follow the search").toBe(
      FACILITY_CATALOG,
    )
    expect(res.activeTotal).toBe(SERVER.activeFacilities)
    expect(res.userTotal).toBe(SERVER.users)
    expect(res.contractTotal).toBe(SERVER.facilityContracts)
  })

  it("gets the catalog count and the status split from one groupBy", async () => {
    await adminGetFacilities({})
    expect(facilityGroupBy).toHaveBeenCalledTimes(1)
    expect(facilityGroupBy.mock.calls[0][0]).toMatchObject({
      by: ["status"],
      _count: true,
    })
    expect(
      facilityCount,
      "groupBy already carries the catalog total",
    ).not.toHaveBeenCalled()
  })

  it("reports 0 active rather than crashing when no facility matches", async () => {
    facilityFindMany.mockResolvedValue([])
    facilityGroupBy.mockResolvedValue([])
    facilityCount.mockResolvedValue(0)
    memberCount.mockResolvedValue(0)
    contractCount.mockResolvedValue(0)
    const res = await adminGetFacilities({ search: "nothing-matches-this" })
    expect(res.total).toBe(0)
    expect(res.catalogTotal).toBe(0)
    expect(res.activeTotal).toBe(0)
  })

  it("aims each query at the scope its number claims", async () => {
    await adminGetFacilities({ search: "lighthouse" })
    const listWhere = facilityFindMany.mock.calls[0][0].where

    expect(listWhere).toEqual({
      name: { contains: "lighthouse", mode: "insensitive" },
    })
    expect(facilityCount.mock.calls[0][0].where).toEqual(listWhere)
    expect(facilityGroupBy.mock.calls[0][0].where).toEqual({})
    expect(memberCount.mock.calls[0][0].where).toEqual({
      organization: { facility: { is: {}, isNot: null } },
    })
    expect(contractCount.mock.calls[0][0].where).toEqual({
      facility: { is: {}, isNot: null },
    })
  })

  it("keeps vendor-org members and orphaned contracts out of facility totals", async () => {
    await adminGetFacilities({})
    expect(memberCount.mock.calls[0][0].where.organization.facility.isNot).toBeNull()
    expect(contractCount.mock.calls[0][0].where.facility.isNot).toBeNull()
  })

  it("keeps the orphan guard on the unfiltered call too", async () => {
    await adminGetFacilities({})
    expect(contractCount.mock.calls[0][0]).toEqual({
      where: { facility: { is: {}, isNot: null } },
    })
    expect(memberCount.mock.calls[0][0]).toEqual({
      where: { organization: { facility: { is: {}, isNot: null } } },
    })
  })
})

const COMPONENTS = join(import.meta.dirname, "..", "..", "..", "..", "components", "admin")

function sourceWithoutComments(file: string): string {
  return readFileSync(join(COMPONENTS, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
}

function statCards(src: string): [string, string][] {
  const re =
    /text-2xl font-bold">\{([^{}]+)\}<\/p>\s*<p className="text-xs text-muted-foreground">([^<]+)<\/p>/g
  return [...src.matchAll(re)].map((m) => [m[1].trim(), m[2].trim()])
}

describe.each([
  [
    "vendor-table.tsx",
    "vendors",
    [
      ["Total Vendors", "catalogTotal"],
      ["Onboarded", "onboardedTotal"],
      ["Vendor Users", "userTotal"],
      ["Contracts (all statuses)", "contractTotal"],
    ],
  ],
  [
    "facility-table.tsx",
    "facilities",
    [
      ["Total Facilities", "catalogTotal"],
      ["Active", "activeTotal"],
      ["Total Users", "userTotal"],
      ["Contracts owned by a facility (all statuses)", "contractTotal"],
    ],
  ],
] as const)("%s stat row", (file, rows, cardSpec) => {
  const src = sourceWithoutComments(file)

  it("renders every card from the whole-catalog total that matches its label", () => {
    const cards = statCards(src)
    expect(cards.map(([, label]) => label)).toEqual(cardSpec.map(([l]) => l))
    cards.forEach(([expr, label], i) => {
      expect(expr, `"${label}" is not a server-side total`).toMatch(
        /^stat\(data\?\.\w+\)$/,
      )
      expect(expr).toBe(`stat(data?.${cardSpec[i][1]})`)
    })
  })

  it("never puts the search's count under a “Total” label", () => {
    expect(src).not.toContain("stat(data?.total)")
  })

  it("derives no card from the returned page", () => {
    for (const method of ["reduce", "filter", "length"]) {
      expect(src, `${rows}.${method} is page-scoped`).not.toContain(`${rows}.${method}(`)
    }
    expect(src).not.toContain(`?? ${rows}.length`)
  })

  it("pages the rows for real instead of labelling the cap", () => {
    expect(src, "no pager").toMatch(/setPage\(/)
    expect(src).toContain("Previous")
    expect(src).toContain("Next")
    expect(src).toContain("data?.pageCount")
    expect(src).toContain("Math.min(pageCount, currentPage + 1)")
    expect(src, "the cap caption outlived the cap").not.toMatch(
      /Showing the first/,
    )
  })

  it("takes every number in the page summary from the server response", () => {
    const summary = src.match(/describeAdminTablePage\(\{[\s\S]*?\}\)/)?.[0] ?? ""
    expect(summary, "no page summary found").not.toBe("")
    expect(summary).toContain(`rowCount: ${rows}.length`)
    for (const field of [
      "page: currentPage",
      "pageSize: data.pageSize",
      "total: data.total",
      "catalogTotal: data.catalogTotal",
      "search: data.search",
    ]) {
      expect(summary, `${field} must come from the server response`).toContain(
        field,
      )
    }
    expect(summary).not.toMatch(new RegExp(`total: ${rows}\\.length`))
  })

  it("reads the page the server served back off the response", () => {
    expect(src).toContain("const currentPage = data?.page ?? 1")
  })

  it("searches on the server rather than inside the page", () => {
    expect(src, "searchKey searches one page").not.toContain("searchKey")
    expect(src).toContain("search: searchTerm")
  })

  it("shows a real zero instead of the loading dash", () => {
    expect(src).toContain(`const stat = (value: number | undefined) => value ?? "—"`)
  })
})
