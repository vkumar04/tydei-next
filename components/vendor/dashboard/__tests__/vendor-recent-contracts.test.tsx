import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { VendorRecentContracts } from "@/components/vendor/dashboard/vendor-recent-contracts"
import { RESTRICTED_CONTRACT_TOOLTIP } from "@/components/vendor/contracts/vendor-contract-columns"

describe("VendorRecentContracts", () => {
  it("links primary rows to the detail page and locks grouped secondaries without a link", () => {
    const html = renderToStaticMarkup(
      <VendorRecentContracts
        data={[
          { id: "c-own", name: "Own", status: "active", facilityName: "F", financialsRestricted: false },
          { id: "c-grp", name: "Grouped", status: "active", facilityName: "F", financialsRestricted: true },
        ]}
      />,
    )
    expect(html).toContain('href="/vendor/contracts/c-own"')
    expect(html).not.toContain('href="/vendor/contracts/c-grp"')
    expect(html).toContain(RESTRICTED_CONTRACT_TOOLTIP)
    expect(html.match(/lucide-lock/g)?.length).toBe(1)
  })

  it("shows no restriction notice when every row is primary", () => {
    const html = renderToStaticMarkup(
      <VendorRecentContracts
        data={[{ id: "c-own", name: "Own", status: "active", facilityName: "F" }]}
      />,
    )
    expect(html).not.toContain(RESTRICTED_CONTRACT_TOOLTIP)
  })
})
