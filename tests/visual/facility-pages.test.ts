import { test, expect, type Locator, type Page } from "@playwright/test"

test.use({ storageState: "tests/visual/.auth/state.json" })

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

async function expectTabs(page: Page, names: (string | RegExp)[]): Promise<void> {
  for (const name of names) {
    const tab =
      typeof name === "string"
        ? page.getByRole("tab", { name, exact: true })
        : page.getByRole("tab", { name })
    await expect(tab.first()).toBeVisible({ timeout: 15_000 })
  }
}

function heroStatValue(page: Page, label: string): Locator {
  return portalContent(page)
    .getByText(label, { exact: true })
    .first()
    .locator("xpath=following-sibling::p[1]")
}

test("dashboard has stat cards + charts", async ({ page }) => {
  await page.goto("/dashboard")
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible({
    timeout: 15_000,
  })
  await expectHeroStats(page, [
    "Active Contracts",
    "Total Spend",
    "Rebates (cash + capital)",
    "Pending Alerts",
  ])
  await expectText(page, ["Rebate breakdown", "Cash rebates", "Capital paydown", "Combined total"])
  await expectTabs(page, ["Overview", "Spend", "Alerts"])
  await expectText(page, ["Monthly Spend & Rebate", "Contract Lifecycle"])
})

test("contracts list has table + filters", async ({ page }) => {
  await page.goto("/dashboard/contracts")
  await expect(page.getByRole("heading", { name: "Contracts", exact: true })).toBeVisible({
    timeout: 15_000,
  })
  await expectTabs(page, [
    "All Contracts",
    /^Pending Approval( \d+)?$/,
    "Compare",
  ])
  await expect(page.locator("table").first()).toBeVisible({ timeout: 15_000 })
})

test("new contract has 3 entry-mode tabs", async ({ page }) => {
  await page.goto("/dashboard/contracts/new")
  await expectTabs(page, ["AI Assistant", "Upload PDF", "Manual Entry"])
  await expectText(page, ["New Contract"])
})

test("cog data has stat cards + tabs", async ({ page }) => {
  await page.goto("/dashboard/cog-data")
  await expectHeroStats(page, [
    "Total Spend",
    "On-Contract",
    "Total Records",
    "Data Range",
  ])
  await expectTabs(page, [
    "COG Data",
    "COG Files",
    "Pricing Files",
    "Pricing List",
  ])
})

test("case costing has stats + tabs + explainer", async ({ page }) => {
  await page.goto("/dashboard/case-costing")
  await expectHeroStats(page, [
    "Total Cases",
    "Avg Cost / Case",
    "Avg Margin",
    "On-Contract Rate",
  ])
  await expectTabs(page, [
    "Cases",
    "Surgeons",
    "Financial",
    "Compliance",
    "Payor Contracts",
  ])
  await expectText(page, ["How Case Costing Works"])
  await expect(
    page.getByRole("button", { name: /Upload Data/i }),
  ).toBeVisible({ timeout: 15_000 })
})

test("analysis page has both surfaces, and the proposal tab strip", async ({
  page,
}) => {
  await page.goto("/dashboard/analysis/prospective")

  await expectTabs(page, ["Current State", "Evaluate Proposals"])
  await expect(
    page.getByRole("heading", { name: "Current State Analysis" }),
  ).toBeVisible({ timeout: 15_000 })

  await page.getByRole("tab", { name: "Evaluate Proposals", exact: true }).click()
  await expect(
    page.getByRole("heading", { name: "Evaluate Vendor Proposals" }),
  ).toBeVisible({ timeout: 20_000 })
  await expectTabs(page, ["Upload", "Manual", "Pricing", "Compare"])
  await expect(
    page.getByRole("tab", { name: /^Proposals \(\d+\)$/ }),
  ).toBeVisible({ timeout: 15_000 })
})

test("renewals has heading + the four expiry buckets", async ({ page }) => {
  await page.goto("/dashboard/renewals")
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
  "renewals headline describes the whole portfolio, not the 365-day window",
  async ({ page }) => {
    await page.goto("/dashboard/contracts")
    const totalContractsStat = heroStatValue(page, "Total Contracts")
    await expect(totalContractsStat).toHaveText(/^[\d,]+$/, {
      timeout: 20_000,
    })
    const portfolioTotal = (await totalContractsStat.innerText()).trim()
    expect(Number(portfolioTotal.replace(/,/g, ""))).toBeGreaterThan(0)

    await page.goto("/dashboard/renewals")
    await expect(
      page.getByRole("heading", { name: "Contract Renewals" }),
    ).toBeVisible({ timeout: 15_000 })
    await expect(
      page.getByText("Expiring in 30 Days", { exact: true }),
    ).toBeVisible({ timeout: 20_000 })

    await expect(page.getByText(/^No contracts on file/)).toHaveCount(0)
    await expect(page.getByText("No contracts", { exact: true })).toHaveCount(0)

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

test("reports page has the contract-type report tabs", async ({ page }) => {
  await page.goto("/dashboard/reports")
  await expectHeroStats(page, ["Contracts", "Vendors", "Active Schedules"])
  await expectTabs(page, [
    "Overview",
    "Usage",
    "Capital",
    "Service",
    "Tie-In",
    "Grouped",
    "Pricing",
    "By Rebate Type",
    "Calculations",
  ])
})

test("settings has all tabs including Vendors + Categories", async ({
  page,
}) => {
  await page.goto("/dashboard/settings")
  await expectTabs(page, [
    "Profile",
    "Notifications",
    "Billing",
    "Members",
    "Facility Access",
    "Alerts",
    "Account",
    "Facilities",
    "Connections",
    "Vendors",
    "Categories",
    "Features",
    "AI Credits",
  ])
})

test("purchase orders page has stats + status tabs", async ({ page }) => {
  await page.goto("/dashboard/purchase-orders")
  await expectHeroStats(page, [
    "Total POs",
    "On-Contract Spend",
    "Off-Contract Spend",
    "Pending Approval",
  ])
  await expect(
    page.getByRole("tab", { name: /^All \(\d+\)$/ }),
  ).toBeVisible({ timeout: 15_000 })
})

test("invoice validation page has stats + review tabs", async ({ page }) => {
  await page.goto("/dashboard/invoice-validation")
  await expectHeroStats(page, [
    "Total Invoices",
    "Awaiting Review",
    "Flagged Variance",
    "Recovered",
  ])
  await expect(
    page.getByRole("tab", { name: /^Flagged Variances \(\d+\)$/ }),
  ).toBeVisible({ timeout: 15_000 })
})

test("alerts page has the four alert buckets", async ({ page }) => {
  await page.goto("/dashboard/alerts")
  await expectHeroStats(page, [
    "Off-Contract",
    "Expiring",
    "Rebates Due",
    "Total Unresolved",
  ])
})

test("ai agent page loads with its chat tabs", async ({ page }) => {
  await page.goto("/dashboard/ai-agent")
  await expect(
    page.getByRole("heading", { name: "AI Assistant" }).first(),
  ).toBeVisible({ timeout: 15_000 })
  await expectTabs(page, ["Chat", "Documents"])
  await expect(page.getByRole("tab", { name: "Reports" })).toHaveCount(0)
})

test("rebate optimizer page loads with its analysis tabs", async ({ page }) => {
  await page.goto("/dashboard/rebate-optimizer")
  await expect(
    page.getByRole("heading", { name: "Spend Rebate Tier Optimizer" }),
  ).toBeVisible({ timeout: 15_000 })
  await expectTabs(page, [
    "Contracts",
    "Projections",
    "Scenarios",
    "Opportunities",
    "Sensitivity",
  ])
})
