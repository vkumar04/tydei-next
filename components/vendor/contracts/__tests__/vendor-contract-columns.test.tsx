import { describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { TableCellContext, ColumnDef } from "@/components/shared/tables/table-features"
import {
  getVendorContractColumns,
  RESTRICTED_CONTRACT_TOOLTIP,
  vendorContractHref,
  type ContractWithFacility,
} from "@/components/vendor/contracts/vendor-contract-columns"
import { DataTable } from "@/components/shared/tables/data-table"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const base: ContractWithFacility = {
  id: "c-own",
  name: "Recon Knees",
  contractNumber: "R-1",
  contractType: "usage",
  status: "active",
  effectiveDate: new Date("2026-01-01"),
  expirationDate: new Date("2099-12-31"),
  totalValue: 500,
  facility: { id: "f1", name: "Lighthouse Surgical Center" },
  productCategory: null,
  financialsRestricted: false,
}
const restricted: ContractWithFacility = {
  ...base,
  id: "c-grp",
  name: "Group Purchasing",
  totalValue: null,
  financialsRestricted: true,
}

function cellHtml(column: ColumnDef<ContractWithFacility>, row: ContractWithFacility): string {
  const { cell } = column
  if (typeof cell !== "function") throw new Error("column has no cell renderer")
  const context = {
    getValue: () => undefined,
    row: { original: row },
  } as unknown as TableCellContext<ContractWithFacility, unknown>
  return renderToStaticMarkup(<>{cell(context)}</>)
}

function column(id: string): ColumnDef<ContractWithFacility> {
  const columns = getVendorContractColumns(vi.fn(), vi.fn())
  const found = columns.find(
    (c) => c.id === id || ("accessorKey" in c && c.accessorKey === id),
  )
  if (!found) throw new Error(`no column ${id}`)
  return found
}

describe("vendor contract list — rows managed by the primary vendor", () => {
  it("offers no detail action on a restricted row and explains why", () => {
    const html = cellHtml(column("actions"), restricted)
    expect(html).toContain(`aria-label="${RESTRICTED_CONTRACT_TOOLTIP}"`)
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toContain('<span class="sr-only">Actions</span>')
    expect(html).not.toContain("<a ")
  })

  it("keeps the action menu on the caller's own contract", () => {
    const html = cellHtml(column("actions"), base)
    expect(html).toContain('<span class="sr-only">Actions</span>')
    expect(html).not.toContain(RESTRICTED_CONTRACT_TOOLTIP)
  })

  it("labels the restricted row name with the tooltip text and hides its value", () => {
    expect(cellHtml(column("name"), restricted)).toContain(RESTRICTED_CONTRACT_TOOLTIP)
    expect(cellHtml(column("name"), base)).not.toContain(RESTRICTED_CONTRACT_TOOLTIP)
    expect(cellHtml(column("totalValue"), restricted)).toBe("—")
  })

  it("renders restricted rows as non-clickable in the table", () => {
    const html = renderToStaticMarkup(
      <DataTable
        columns={getVendorContractColumns(vi.fn(), vi.fn())}
        data={[base, restricted]}
        onRowClick={vi.fn()}
        isRowClickable={(row) => vendorContractHref(row) !== null}
        pagination={false}
      />,
    )
    const rows = html.match(/<tr[^>]*>/g) ?? []
    const bodyRows = rows.filter((r) => !r.includes("aria-hidden") && r !== rows[0])
    expect(bodyRows).toHaveLength(2)
    expect(bodyRows.filter((r) => r.includes("cursor-pointer"))).toHaveLength(1)
    expect(bodyRows.filter((r) => r.includes('aria-disabled="true"'))).toHaveLength(1)
  })

  it("links the name of a primary-owned contract to its detail page", () => {
    const html = cellHtml(column("name"), base)
    expect(html).toContain('href="/vendor/contracts/c-own"')
    expect(html).toContain(">Recon Knees</a>")
  })

  it("links a submission to its edit page", () => {
    const pending = { ...base, id: "p-1", pendingStatus: "submitted" }
    expect(vendorContractHref(pending)).toBe("/vendor/contracts/pending/p-1/edit")
    expect(cellHtml(column("name"), pending)).toContain(
      'href="/vendor/contracts/pending/p-1/edit"',
    )
  })

  it("keeps a grouped-secondary row unlinked", () => {
    expect(vendorContractHref(restricted)).toBeNull()
    expect(cellHtml(column("name"), restricted)).not.toContain("<a ")
  })
})

describe("vendor contract list — a draft with no dates", () => {
  it("shows a dash for a missing end date, never today", () => {
    const draft: ContractWithFacility = { ...base, id: "p-1", effectiveDate: null, expirationDate: null, pendingStatus: "draft" }
    expect(cellHtml(column("expirationDate"), draft)).toBe("—")
  })

  it("maps a pending submission's missing dates to null", () => {
    const src = readFileSync(
      join(process.cwd(), "components/vendor/contracts/vendor-contract-list.tsx"),
      "utf8",
    )
    expect(src).toContain("effectiveDate: pc.effectiveDate ? new Date(pc.effectiveDate) : null")
    expect(src).toContain("expirationDate: pc.expirationDate ? new Date(pc.expirationDate) : null")
    expect(src).not.toMatch(/Date\) : new Date\(\)/)
  })
})
