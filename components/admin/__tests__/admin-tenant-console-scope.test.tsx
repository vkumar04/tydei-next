import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { QueryClient } from "@tanstack/react-query"
import type { RowData } from "@tanstack/react-table"
import type {
  TableCellContext,
  ColumnDef,
} from "@/components/shared/tables/table-features"

import {
  describeAdminTablePage,
  describeAdminTableControlScope,
} from "@/components/admin/admin-table-page-summary"
import { getAdminVendorColumns } from "@/components/admin/vendor-columns"
import { getFacilityColumns } from "@/components/admin/facility-columns"
import type { AdminVendorRow } from "@/lib/actions/admin/vendors"
import type { AdminFacilityRow } from "@/lib/actions/admin/facilities"
import { queryKeys } from "@/lib/query-keys"

const VENDORS = ["vendor", "vendors"] as const
const FACILITIES = ["facility", "facilities"] as const

describe("describeAdminTablePage", () => {
  it("reports the whole-set total, not the size of the page", () => {
    const label = describeAdminTablePage({
      rowCount: 20,
      page: 1,
      pageSize: 20,
      total: 200,
      catalogTotal: 200,
      search: "",
      noun: VENDORS,
    })
    expect(label).toBe("Showing 1–20 of 200 vendors")
    expect(label).not.toBe("Showing 1–20 of 20 vendors")
  })

  it("moves the range with the page so rank 176 is visibly reachable", () => {
    expect(
      describeAdminTablePage({
        rowCount: 20,
        page: 9,
        pageSize: 20,
        total: 200,
        catalogTotal: 200,
        search: "",
        noun: VENDORS,
      }),
    ).toBe("Showing 161–180 of 200 vendors")
  })

  it("handles a short final page", () => {
    expect(
      describeAdminTablePage({
        rowCount: 7,
        page: 11,
        pageSize: 20,
        total: 207,
        catalogTotal: 207,
        search: "",
        noun: VENDORS,
      }),
    ).toBe("Showing 201–207 of 207 vendors")
  })

  it("keeps the matching count and the console's whole scope separately labelled", () => {
    const label = describeAdminTablePage({
      rowCount: 1,
      page: 1,
      pageSize: 20,
      total: 1,
      catalogTotal: 200,
      search: "stryk",
      noun: VENDORS,
    })
    expect(label).toBe("Showing 1–1 of 1 vendor matching “stryk” (of 200 total)")
  })

  it("is the ONLY place the search's count appears, so it names the catalog too", () => {
    const label = describeAdminTablePage({
      rowCount: 1,
      page: 1,
      pageSize: 20,
      total: 1,
      catalogTotal: 200,
      search: "stryker",
      noun: VENDORS,
    })
    expect(label).toContain("of 1 vendor")
    expect(label).toContain("(of 200 total)")
  })

  it("pluralises the two counts independently", () => {
    expect(
      describeAdminTablePage({
        rowCount: 0,
        page: 1,
        pageSize: 20,
        total: 0,
        catalogTotal: 1,
        search: "zimmer",
        noun: VENDORS,
      }),
    ).toBe("No vendors match “zimmer” — searched all 1 vendor.")
  })

  it("says an empty search covered the whole console, not just this page", () => {
    expect(
      describeAdminTablePage({
        rowCount: 0,
        page: 1,
        pageSize: 20,
        total: 0,
        catalogTotal: 200,
        search: " zimme r ".trim(),
        noun: VENDORS,
      }),
    ).toBe("No vendors match “zimme r” — searched all 200 vendors.")
  })

  it("never renders a backwards range when the page holds no rows", () => {
    const label = describeAdminTablePage({
      rowCount: 0,
      page: 2,
      pageSize: 20,
      total: 200,
      catalogTotal: 200,
      search: "",
      noun: VENDORS,
    })
    expect(label).toBe("No vendors on page 2 — 200 vendors in total.")
    expect(label).not.toMatch(/21–20/)
  })

  it("distinguishes an empty console from an empty search result", () => {
    expect(
      describeAdminTablePage({
        rowCount: 0,
        page: 1,
        pageSize: 20,
        total: 0,
        catalogTotal: 0,
        search: "",
        noun: FACILITIES,
      }),
    ).toBe("No facilities yet.")
  })

  it("ignores a whitespace-only search the way the server does", () => {
    expect(
      describeAdminTablePage({
        rowCount: 2,
        page: 1,
        pageSize: 20,
        total: 2,
        catalogTotal: 2,
        search: "   ",
        noun: FACILITIES,
      }),
    ).toBe("Showing 1–2 of 2 facilities")
  })
})

describe("describeAdminTableControlScope", () => {
  it("says which controls see one page and which see all of them", () => {
    expect(
      describeAdminTableControlScope({
        rowCount: 20,
        pageCount: 10,
        catalogTotal: 200,
        noun: VENDORS,
      }),
    ).toBe(
      "Sorting and the column filters apply to the 20 rows on this page; " +
        "search covers all 200 vendors.",
    )
  })

  it("stays quiet when one page IS the whole set", () => {
    expect(
      describeAdminTableControlScope({
        rowCount: 2,
        pageCount: 1,
        catalogTotal: 2,
        noun: FACILITIES,
      }),
    ).toBeNull()
  })
})

function cellText<T extends RowData>(column: ColumnDef<T>, row: T, value: unknown): string {
  const { cell } = column
  if (typeof cell !== "function") throw new Error("column has no cell renderer")
  const context = {
    getValue: () => value,
    row: { original: row },
  } as unknown as TableCellContext<T, unknown>
  return renderToStaticMarkup(<>{cell(context)}</>)
    .replace(/<[^>]*>/g, "")
    .trim()
}

function accessorValue<T extends RowData>(column: ColumnDef<T>, row: T): unknown {
  const accessor = "accessorFn" in column ? column.accessorFn : undefined
  if (typeof accessor !== "function") {
    throw new Error("column has no accessorFn")
  }
  return accessor(row, 0)
}

function vendorRow(overrides: Partial<AdminVendorRow> = {}): AdminVendorRow {
  return {
    id: "v-1",
    name: "Stryker",
    code: null,
    contactName: null,
    contactEmail: null,
    status: "active",
    tier: "standard",
    contractCount: 1,
    userCount: 0,
    divisionCount: 0,
    createdAt: "2026-04-07T15:33:18.313Z",
    canHaveUsers: true,
    ...overrides,
  }
}

function facilityRow(overrides: Partial<AdminFacilityRow> = {}): AdminFacilityRow {
  return {
    id: "f-1",
    name: "Lighthouse Surgical Center",
    type: "asc",
    city: "Boston",
    state: "MA",
    beds: 12,
    status: "active",
    healthSystemName: null,
    userCount: 3,
    contractCount: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    canHaveUsers: true,
    ...overrides,
  }
}

const managedVendors: string[] = []
const vendorColumns = getAdminVendorColumns(
  () => {},
  () => {},
  (v) => managedVendors.push(v.id),
)
const facilityColumns = getFacilityColumns(
  () => {},
  () => {},
  () => {},
)

const vendorTier = vendorColumns.find((c) => c.id === "tier")
const facilityStatus = facilityColumns.find((c) => c.id === "status")

describe("Vendor.tier column", () => {
  it("no longer calls an unsettable service tier a Category", () => {
    expect(vendorTier, "the tier column disappeared entirely").toBeDefined()
    expect(vendorTier?.header).toBe("Tier")
    for (const column of vendorColumns) {
      expect(column.header).not.toBe("Category")
    }
  })

  it("offers a faceted filter now that the edit dialog writes the tier", () => {
    expect(vendorTier?.meta?.filterVariant).toBe("select")
  })

  it("gives the filter list the same strings the cells show", () => {
    for (const [tier, label] of [
      ["standard", "Standard"],
      ["premium", "Premium"],
    ] as const) {
      const row = vendorRow({ tier })
      expect(accessorValue(vendorTier!, row)).toBe(label)
      expect(cellText(vendorTier!, row, label)).toBe(label)
    }
  })
})

describe("vendor row actions", () => {
  it("wires Manage Users to the callback instead of a no-op", () => {
    const column = vendorColumns.find((c) => c.id === "actions")
    const { cell } = column ?? {}
    if (typeof cell !== "function") throw new Error("actions column has no cell")
    const context = { row: { original: vendorRow({ id: "v-42" }) } } as unknown as TableCellContext<
      AdminVendorRow,
      unknown
    >
    const element = cell(context) as { props: { actions: { label: string; onClick: () => void }[] } }
    const labels = element.props.actions.map((a) => a.label)
    expect(labels).not.toContain("Manage Reps")
    element.props.actions.find((a) => a.label === "Manage Users")?.onClick()
    expect(managedVendors).toEqual(["v-42"])
  })

  it("shows people and divisions as separate columns", () => {
    const keys = vendorColumns.map((c) => ("accessorKey" in c ? c.accessorKey : c.id))
    expect(keys).toContain("userCount")
    expect(keys).toContain("divisionCount")
    expect(keys).not.toContain("repCount")
  })
})

describe("Facility.status column", () => {
  it("keeps the column, because the Stripe webhook really writes it", () => {
    expect(facilityStatus, "the status column disappeared entirely").toBeDefined()
    expect(facilityStatus?.meta?.filterVariant).toBe("select")
  })

  it("gives the filter list the same strings the cells show", () => {
    for (const status of ["active", "inactive"]) {
      const row = facilityRow({ status })
      const faceted = accessorValue(facilityStatus!, row)
      expect(typeof faceted).toBe("string")
      expect(cellText(facilityStatus!, row, faceted)).toBe(faceted)
    }
  })

  it("carries an explicit id, as TanStack v8 requires alongside accessorFn", () => {
    for (const column of [vendorTier, facilityStatus]) {
      expect("accessorFn" in column!).toBe(true)
      expect(column?.id).toBeTruthy()
    }
  })
})

describe("queryKeys.admin tenant families", () => {
  function seeded(): QueryClient {
    const qc = new QueryClient()
    qc.setQueryData(queryKeys.admin.vendors({ page: 1, search: "" }), { vendors: [] })
    qc.setQueryData(queryKeys.admin.vendors({ page: 9, search: "" }), { vendors: [] })
    qc.setQueryData(queryKeys.admin.vendorOptions(), [])
    qc.setQueryData(queryKeys.admin.facilities({ page: 1, search: "" }), { facilities: [] })
    qc.setQueryData(queryKeys.admin.facilityOptions(), [])
    return qc
  }

  it("refreshes the Access picker when a tenant is created", () => {
    const qc = seeded()
    const matched = qc
      .getQueryCache()
      .findAll({ queryKey: queryKeys.admin.vendorsBase })
      .map((q) => q.queryKey)
    expect(matched).toContainEqual(queryKeys.admin.vendorOptions())
    expect(matched).toHaveLength(3)
  })

  it("matches from the bare no-filter call too, not just the explicit base", () => {
    const qc = seeded()
    expect(queryKeys.admin.vendors()).toEqual(queryKeys.admin.vendorsBase)
    expect(queryKeys.admin.facilities()).toEqual(queryKeys.admin.facilitiesBase)
    expect(
      qc.getQueryCache().findAll({ queryKey: queryKeys.admin.vendors() }),
    ).toHaveLength(3)
    expect(
      qc.getQueryCache().findAll({ queryKey: queryKeys.admin.facilities() }),
    ).toHaveLength(2)
  })

  it("does not let the two consoles invalidate each other", () => {
    const qc = seeded()
    const facilityKeys = qc
      .getQueryCache()
      .findAll({ queryKey: queryKeys.admin.facilitiesBase })
      .map((q) => q.queryKey)
    expect(facilityKeys).not.toContainEqual(queryKeys.admin.vendorOptions())
  })

  it("never appends `undefined` to a no-filter admin list key", () => {
    const factories = {
      facilities: queryKeys.admin.facilities,
      vendors: queryKeys.admin.vendors,
      users: queryKeys.admin.users,
      subscriptions: queryKeys.admin.subscriptions,
      invoices: queryKeys.admin.invoices,
      payorContracts: queryKeys.admin.payorContracts,
    }
    for (const [name, factory] of Object.entries(factories)) {
      const base = factory()
      expect(base, `${name}() padded its key with undefined`).not.toContain(
        undefined,
      )
      expect(base, `${name}() should be the 2-element family prefix`).toHaveLength(2)
      const filtered = factory({ status: "active" })
      expect(filtered.slice(0, base.length), `${name}`).toEqual([...base])
    }
  })

  it("lets one bare invalidation reach every filtered read in a family", () => {
    const qc = new QueryClient()
    qc.setQueryData(queryKeys.admin.payorContracts(), { contracts: [] })
    qc.setQueryData(queryKeys.admin.payorContracts({ status: "active" }), {
      total: 0,
    })
    expect(
      qc
        .getQueryCache()
        .findAll({ queryKey: queryKeys.admin.payorContracts() }),
    ).toHaveLength(2)
  })

  it("keys each page separately so paging is not one shared cache entry", () => {
    const qc = seeded()
    expect(
      qc.getQueryCache().findAll({
        queryKey: queryKeys.admin.vendors({ page: 9, search: "" }),
      }),
    ).toHaveLength(1)
  })
})
