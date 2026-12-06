import { test, expect, type Locator, type Page } from "@playwright/test"
import { waitForStreamedSegments } from "../support/test"

test.use({ storageState: "tests/visual/.auth/vendor.json" })

function portalContent(page: Page): Locator {
  return page.locator('[data-slot="sidebar-inset"]')
}

async function expectText(page: Page, texts: string[]): Promise<void> {
  for (const t of texts) {
    await expect(page.getByText(t, { exact: false }).first()).toBeVisible({
      timeout: 10_000,
    })
  }
}

async function expectHeroStats(page: Page, labels: string[]): Promise<void> {
  const content = portalContent(page)
  for (const label of labels) {
    await expect(content.getByText(label, { exact: true }).first()).toBeVisible(
      { timeout: 15_000 },
    )
  }
}

async function expectTabs(page: Page, names: string[]): Promise<void> {
  for (const name of names) {
    await expect(
      page.getByRole("tab", { name, exact: true }).first(),
    ).toBeVisible({ timeout: 15_000 })
  }
}

function heroStatValue(page: Page, label: string): Locator {
  return portalContent(page)
    .getByText(label, { exact: true })
    .first()
    .locator("xpath=following-sibling::p[1]")
}

test("vendor dashboard has stat cards", async ({ page }) => {
  await page.goto("/vendor")
  await expect(
    page.getByRole("heading", { name: "Vendor Dashboard" }),
  ).toBeVisible({ timeout: 15_000 })
  await expectHeroStats(page, [
    "Active Contracts",
    "Active Facilities",
    "Sales (Trailing 12 Mo)",
    "Rebates Earned (cash + capital)",
  ])
  await page.waitForURL(/\/vendor\/dashboard(?:[?#]|$)/, { timeout: 15_000 })
  const heroStats = portalContent(page)
    .locator("section")
    .filter({ has: page.getByText("Rebates Earned (cash + capital)", { exact: true }) })
    .first()
  await expect(heroStats.getByTestId("rebate-capital-breakdown").first()).toContainText(
    "Capital paydown",
    { timeout: 15_000 },
  )
  await expectTabs(page, ["Overview", "Performance", "Contracts"])
})

test("vendor contracts list has stat cards + tabs", async ({ page }) => {
  await page.goto("/vendor/contracts")
  await expect(
    page.getByRole("heading", { name: "My Contracts" }),
  ).toBeVisible({ timeout: 15_000 })
  await expectHeroStats(page, [
    "Total Contracts",
    "Active",
    "Facilities Served",
    "Total Value",
  ])
  await expectTabs(page, [
    "All",
    "Draft",
    "Submitted",
    "Pending",
    "Active",
    "Rejected",
  ])
})

test("vendor new contract has 3 entry modes", async ({ page }) => {
  await page.goto("/vendor/contracts/new")
  await expectTabs(page, ["AI Assistant", "Upload PDF", "Manual Entry"])
})

test("vendor prospective has 3 tabs", async ({ page }) => {
  await page.goto("/vendor/prospective")
  await expectText(page, ["Prospective Analysis"])
  await expectTabs(page, ["Opportunities", "Proposals", "Benchmarks"])
  await expect(page.getByRole("tab", { name: "Analytics" })).toHaveCount(0)
  await expectHeroStats(page, [
    "Total Proposals",
    "Projected Annual Spend",
    "Avg Deal Score",
  ])
})

test("vendor market share has charts + breakdown", async ({ page }) => {
  await page.goto("/vendor/market-share")
  await expect(
    page.getByRole("heading", { name: "Market Share Analysis" }),
  ).toBeVisible({ timeout: 15_000 })
  await expectTabs(page, ["Overview", "By Category", "By Facility", "Competitors"])
  await expectText(page, ["Category Breakdown", "Growth Opportunities"])
})

test("vendor performance page loads", async ({ page }) => {
  await page.goto("/vendor/performance")
  await expectHeroStats(page, [
    "On-Contract Spend",
    "Rebates Earned",
    "Avg Compliance",
    "Active Contracts",
  ])
  await expectTabs(page, [
    "Overview",
    "By Contract",
    "Rebate Progress",
    "By Category",
  ])
})

test("vendor purchase orders page loads", async ({ page }) => {
  await page.goto("/vendor/purchase-orders")
  await expect(
    page.getByRole("heading", { name: "Purchase Orders" }),
  ).toBeVisible({ timeout: 15_000 })
  await expectHeroStats(page, [
    "Total POs",
    "Total Value",
    "Pending Approval",
    "Completion Rate",
  ])
})

test("vendor invoices page loads", async ({ page }) => {
  await page.goto("/vendor/invoices")
  await expect(
    page.getByRole("heading", { name: "Invoices", exact: true }),
  ).toBeVisible({ timeout: 15_000 })
  await expectHeroStats(page, [
    "Total Invoiced",
    "Paid",
    "Outstanding",
    "Disputed",
  ])
})

test("vendor renewals page loads", async ({ page }) => {
  await page.goto("/vendor/renewals")
  await expect(
    page.getByRole("heading", { name: "Contract Renewals" }),
  ).toBeVisible({ timeout: 15_000 })
  await expectHeroStats(page, [
    "Expiring in 30 Days",
    "Expiring in 60 Days",
    "Expiring in 90 Days",
    "At-Risk",
  ])
})

test(
  "vendor renewals headline describes the whole portfolio, not the 365-day window",
  async ({ page }) => {

    await page.goto("/vendor/contracts")
    const totalContractsStat = heroStatValue(page, "Total Contracts")
    await expect(totalContractsStat).toHaveText(/^[\d,]+$/, {
      timeout: 60_000,
    })
    const portfolioTotal = (await totalContractsStat.innerText()).trim()
    expect(Number(portfolioTotal.replace(/,/g, ""))).toBeGreaterThan(0)

    await page.goto("/vendor/renewals")
    await waitForStreamedSegments(page)
    await expect(
      page.getByText("Expiring in 30 Days", { exact: true }),
    ).toBeVisible({ timeout: 20_000 })

    const headline = await page
      .getByText(
        /(No contracts on file yet\.|All \d+ contracts are more than 90 days from expiration\.|\d+ contracts? expire in the next 90 days\.)/,
      )
      .first()
      .innerText()
    const claimed = headline.match(/All (\d+) contracts/)?.[1] ?? null
    expect(
      claimed,
      `renewals hero headline was "${headline}" — it should name all ${portfolioTotal} contracts`,
    ).toBe(portfolioTotal)
  },
)

test("vendor settings page loads", async ({ page }) => {
  await page.goto("/vendor/settings")
  await expectText(page, ["Vendor workspace"])
  await expectTabs(page, [
    "Profile",
    "Identity",
    "Notifications",
    "Organization",
    "Divisions",
    "Connections",
    "COGS",
    "Alerts",
    "Billing",
    "AI Credits",
  ])
})

test("vendor alerts page loads", async ({ page }) => {
  await page.goto("/vendor/alerts")
  await expectHeroStats(page, [
    "Unresolved",
    "High Priority",
    "Medium Priority",
    "Resolved",
  ])
})

test("vendor ai agent page loads", async ({ page }) => {
  await page.goto("/vendor/ai-agent")
  await expect(
    page.getByRole("heading", { name: "AI Vendor Assistant" }),
  ).toBeVisible({ timeout: 15_000 })
})

test("vendor reports page loads", async ({ page }) => {
  await page.goto("/vendor/reports")
  await expectHeroStats(page, ["Report types"])
  for (const removed of ["Generated (MTD)", "Scheduled", "Last Sent", "Facilities Reached"]) {
    await expect(page.getByText(removed, { exact: true })).toHaveCount(0)
  }
  await expectTabs(page, ["Overview", "Usage", "Capital", "Service", "Tie-In"])
})
