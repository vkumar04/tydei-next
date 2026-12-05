import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { VendorCogMatchBadge } from "@/components/vendor/settings/tabs/vendor-cog-match-badge"

describe("VendorCogMatchBadge", () => {
  it("shows Price variance for a stale row still flagged on contract", () => {
    const html = renderToStaticMarkup(
      <VendorCogMatchBadge row={{ isOnContract: true, matchStatus: "price_variance" }} />,
    )
    expect(html).toContain("Price variance")
    expect(html).not.toContain("On contract")
  })

  it("shows Price variance for a re-matched price_variance row", () => {
    const html = renderToStaticMarkup(
      <VendorCogMatchBadge row={{ isOnContract: false, matchStatus: "price_variance" }} />,
    )
    expect(html).toContain("Price variance")
  })

  it("shows On contract and Off contract for the other statuses", () => {
    expect(
      renderToStaticMarkup(
        <VendorCogMatchBadge row={{ isOnContract: true, matchStatus: "on_contract" }} />,
      ),
    ).toContain("On contract")
    expect(
      renderToStaticMarkup(
        <VendorCogMatchBadge row={{ isOnContract: false, matchStatus: "off_contract_item" }} />,
      ),
    ).toContain("Off contract")
  })

  it("is the badge the vendor COGS table renders", () => {
    const src = readFileSync(join(__dirname, "..", "cogs-tab.tsx"), "utf8")
    expect(src).toContain("<VendorCogMatchBadge row={row} />")
  })
})
