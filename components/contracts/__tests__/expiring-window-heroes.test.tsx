import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { ContractsHero } from "@/components/contracts/contracts-hero"
import { VendorContractsHero } from "@/components/vendor/contracts/vendor-contracts-hero"
import { CONTRACT_EXPIRING_WINDOW_DAYS } from "@/lib/contracts/lifecycle-status"

const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("contracts heroes print the window the server counted", () => {
  it("facility hero says 'expiring in 90 days' from the returned window", () => {
    const html = text(
      renderToStaticMarkup(
        <ContractsHero
          totalContracts={6}
          activeCount={5}
          totalValue={1}
          rebatesYTD={0}
          expiringSoon={1}
          expiringSoonWindowDays={CONTRACT_EXPIRING_WINDOW_DAYS}
          scopeLabel="This facility"
        />,
      ),
    )
    expect(html).toContain("1 expiring in 90 days")
    expect(html).not.toContain("expiring in 30 days")
  })

  it("vendor hero says 'expiring in 90 days' from the returned window, not a hard-coded 30", () => {
    const html = text(
      renderToStaticMarkup(
        <VendorContractsHero
          totalContracts={3}
          activeCount={3}
          facilitiesServed={1}
          totalValue={1}
          submittedForReview={{ count: 0, totalValue: 0 }}
          expiringSoon={2}
          expiringSoonWindowDays={CONTRACT_EXPIRING_WINDOW_DAYS}
        />,
      ),
    )
    expect(html).toContain("2 expiring in 90 days")
    expect(html).not.toContain("expiring in 30 days")
  })

  it("shows no badge until the window is known", () => {
    const html = text(
      renderToStaticMarkup(
        <VendorContractsHero
          totalContracts={3}
          activeCount={3}
          facilitiesServed={1}
          totalValue={1}
          submittedForReview={{ count: 0, totalValue: 0 }}
          expiringSoon={2}
        />,
      ),
    )
    expect(html).not.toContain("expiring in")
  })
})
