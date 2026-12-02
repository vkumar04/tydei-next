import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"
import { queryKeys } from "@/lib/query-keys"

const read = (file: string) => readFileSync(path.resolve(__dirname, "..", file), "utf8")

describe("admin billing page loads only what it shows", () => {
  const client = read("billing-client.tsx")
  const exportButton = read("billing-export-button.tsx")

  it("the page reads a cursor page and a status-filtered summary, never the full export", () => {
    expect(client).toMatch(/getStripeInvoicePage\(/)
    expect(client).toMatch(/getStripeInvoiceSummary\(/)
    expect(client).toMatch(/useInfiniteQuery\(/)
    expect(client).not.toMatch(/exportStripeInvoices/)
  })

  it("the export walks Stripe only when the button is clicked", () => {
    expect(exportButton).toMatch(/exportStripeInvoices\(\)/)
    expect(exportButton).toMatch(/useMutation\(/)
    expect(exportButton).not.toMatch(/useQuery\(/)
  })

  it("the summary and page keys share the admin invoices prefix", () => {
    const base = queryKeys.admin.invoices()
    expect(queryKeys.admin.invoicePages().slice(0, base.length)).toEqual([...base])
    expect(queryKeys.admin.invoiceSummary().slice(0, base.length)).toEqual([...base])
  })
})
