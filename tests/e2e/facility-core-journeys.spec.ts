import { test, expect } from "../support/test"
import { type Page } from "@playwright/test"

test.use({ storageState: "tests/e2e/.auth/facility.json" })

const DEMO_FACILITY = "Lighthouse Surgical Center"

const LOAD = 20_000

function content(page: Page) {
  return page.getByRole("main").last()
}

async function expectNoErrorShell(page: Page, route: string) {
  for (const pattern of [
    /something went wrong/i,
    /an error occurred/i,
    /application error/i,
  ]) {
    await expect(
      page.getByText(pattern),
      `${route} rendered an error shell matching ${pattern}`,
    ).toHaveCount(0)
  }
}

async function expectHeroStats(page: Page, labels: string[]) {
  for (const label of labels) {
    await expect(
      content(page).getByText(label, { exact: true }).first(),
      `missing hero stat "${label}"`,
    ).toBeVisible({ timeout: LOAD })
  }
}

test.describe("facility dashboard home", () => {
  test("hero stat cards and tabs render", async ({ page }) => {
    await page.goto("/dashboard")

    await expect(
      page.getByRole("heading", { name: "Dashboard", level: 1 }),
    ).toBeVisible({ timeout: LOAD })

    await expectHeroStats(page, [
      "Active Contracts",
      "Total Spend",
      "Rebates (cash + capital)",
      "Pending Alerts",
    ])
    const breakdown = content(page).getByTestId("rebate-capital-breakdown")
    await expect(breakdown).toBeVisible({ timeout: LOAD })
    for (const label of ["Cash rebates", "Capital paydown", "Combined total"]) {
      await expect(breakdown.getByRole("rowheader", { name: label })).toBeVisible()
    }

    await expect(
      content(page).getByText(/YTD spend tracked across/i),
    ).toBeVisible({ timeout: LOAD })

    for (const tab of ["Overview", "Spend", "Alerts"]) {
      await expect(page.getByRole("tab", { name: tab })).toBeVisible()
    }

    await expectNoErrorShell(page, "/dashboard")
  })

  test("Spend tab shows the spend summary strip, not a copy of Overview", async ({
    page,
  }) => {
    await page.goto("/dashboard")
    await expect(
      page.getByRole("heading", { name: "Dashboard", level: 1 }),
    ).toBeVisible({ timeout: LOAD })

    await page.getByRole("tab", { name: "Spend" }).click()

    for (const label of [
      "On-contract spend (YTD)",
      "Off-contract spend (YTD)",
      "On-contract share",
      "Rebate yield (YTD)",
    ]) {
      await expect(content(page).getByText(label, { exact: true })).toBeVisible({
        timeout: LOAD,
      })
    }

    await expectNoErrorShell(page, "/dashboard (Spend tab)")
  })
})

test.describe("rebate optimizer", () => {
  test("page header, control bar and hero render", async ({ page }) => {
    await page.goto("/dashboard/rebate-optimizer")

    await expect(
      page.getByRole("heading", {
        name: "Spend Rebate Tier Optimizer",
        level: 1,
      }),
    ).toBeVisible({ timeout: LOAD })

    await expect(
      content(page).getByText("Vendor", { exact: true }).first(),
    ).toBeVisible()
    await expect(page.getByRole("combobox").first()).toBeVisible({
      timeout: LOAD,
    })
    await expect(
      content(page).getByText("Contracts", { exact: true }).first(),
    ).toBeVisible()
    await expect(
      page.getByRole("link", { name: /rebate reports/i }),
    ).toBeVisible()

    await expectHeroStats(page, [
      "Projected this period",
      "Potential Additional",
      "Close to Next Tier",
    ])

    await expectNoErrorShell(page, "/dashboard/rebate-optimizer")
  })

  test("renders either the optimizer tabs or the explicit empty state", async ({
    page,
  }) => {
    await page.goto("/dashboard/rebate-optimizer")
    await expect(
      page.getByRole("heading", { name: "Spend Rebate Tier Optimizer" }),
    ).toBeVisible({ timeout: LOAD })

    const tabs = page.getByRole("tab", { name: "Contracts" })
    const empty = content(page).getByText(/no optimizable contracts/i)
    await expect(tabs.or(empty).first()).toBeVisible({ timeout: LOAD })

    await expectNoErrorShell(page, "/dashboard/rebate-optimizer")
  })
})

test.describe("renewals", () => {
  test("header, hero stats and filter controls render", async ({ page }) => {
    await page.goto("/dashboard/renewals")

    await expect(
      page.getByRole("heading", { name: "Contract Renewals", level: 1 }),
    ).toBeVisible({ timeout: LOAD })

    await expectHeroStats(page, [
      "Expiring in 30 Days",
      "Expiring in 60 Days",
      "Expiring in 90 Days",
      "At-Risk",
    ])

    await expect(
      page.getByLabel("Search contracts or vendors"),
    ).toBeVisible()
    await expect(
      page.getByRole("button", { name: /export calendar/i }),
    ).toBeVisible()
    await expect(
      page.getByRole("button", { name: /alert settings/i }),
    ).toBeVisible()

    await expectNoErrorShell(page, "/dashboard/renewals")
  })

  test("renewals table exposes its column structure", async ({ page }) => {
    await page.goto("/dashboard/renewals")
    await expect(
      page.getByRole("heading", { name: "Contract Renewals" }),
    ).toBeVisible({ timeout: LOAD })

    const table = page.getByRole("table")
    const noContracts = content(page)
      .getByText(/No upcoming renewals/i)
      .first()
    await expect(table.first().or(noContracts).first()).toBeVisible({
      timeout: LOAD,
    })

    test.skip(
      await noContracts.isVisible(),
      "seed has no contracts, so there is no renewals table to assert on",
    )

    for (const label of ["All", "Critical", "Warning", "Upcoming", "On Track"]) {
      await expect(
        page.getByRole("tab", { name: new RegExp(`^${label} \\(`) }),
      ).toBeVisible()
    }

    for (const header of [
      "Status",
      "Contract",
      "Vendor",
      "Expires",
      "Days Left",
    ]) {
      await expect(
        page.getByRole("columnheader", { name: header, exact: true }),
        `renewals table is missing the "${header}" column`,
      ).toBeVisible()
    }
    await expect(
      page.getByRole("columnheader", { name: /^Commitment/ }),
    ).toBeVisible()

    await expectNoErrorShell(page, "/dashboard/renewals")
  })
})

test.describe("case costing", () => {
  test("explainer, hero and all five tabs render", async ({ page }) => {
    await page.goto("/dashboard/case-costing")

    await expect(
      page.getByRole("heading", { name: "How Case Costing Works" }),
    ).toBeVisible({ timeout: LOAD })

    await expectHeroStats(page, [
      "Total Cases",
      "Avg Cost / Case",
      "Avg Margin",
      "On-Contract Rate",
    ])

    await expect(
      content(page).getByText(new RegExp(`cases? costed.*${DEMO_FACILITY}`)),
    ).toBeVisible({ timeout: LOAD })

    for (const tab of [
      "Cases",
      "Surgeons",
      "Financial",
      "Compliance",
      "Payor Contracts",
    ]) {
      await expect(page.getByRole("tab", { name: tab })).toBeVisible()
    }

    await expectNoErrorShell(page, "/dashboard/case-costing")
  })

  test("Cases tab renders its table or a real empty state", async ({
    page,
  }) => {
    await page.goto("/dashboard/case-costing")
    await expect(page.getByRole("tab", { name: "Cases" })).toBeVisible({
      timeout: LOAD,
    })

    await page.getByRole("tab", { name: "Cases" }).click()

    const table = page.getByRole("table")
    const empty = content(page).getByText("No cases match")
    await expect(table.first().or(empty)).toBeVisible({ timeout: LOAD })

    await expectNoErrorShell(page, "/dashboard/case-costing (Cases tab)")
  })
})

test.describe("purchase orders", () => {
  test("hero, filter controls and PO table render", async ({ page }) => {
    await page.goto("/dashboard/purchase-orders")

    await expectHeroStats(page, [
      "Total POs",
      "On-Contract Spend",
      "Off-Contract Spend",
      "Pending Approval",
    ])

    const emptyCard = content(page).getByText("No purchase orders yet").first()
    const search = page.getByLabel("Search purchase orders")
    await expect(search.or(emptyCard)).toBeVisible({ timeout: LOAD })

    test.skip(
      !(await search.isVisible()),
      "seed has no purchase orders for this facility",
    )

    await expect(search).toBeVisible()
    await expect(content(page).getByText("All Vendors")).toBeVisible()
    await expect(content(page).getByText("All Status").first()).toBeVisible()

    for (const label of ["All", "On Contract", "Off Contract", "Pending"]) {
      await expect(
        page.getByRole("tab", { name: new RegExp(`^${label} \\(`) }),
      ).toBeVisible()
    }

    for (const header of [
      "PO ID",
      "Vendor",
      "Contract",
      "Status",
      "Created",
      "Items",
      "Total",
    ]) {
      await expect(
        page.getByRole("columnheader", { name: header, exact: true }),
        `PO table is missing the "${header}" column`,
      ).toBeVisible()
    }

    await expectNoErrorShell(page, "/dashboard/purchase-orders")
  })
})

test.describe("invoice validation", () => {
  test("hero, control bar, tabs and discrepancy table render", async ({
    page,
  }) => {
    await page.goto("/dashboard/invoice-validation")

    await expectHeroStats(page, [
      "Total Invoices",
      "Awaiting Review",
      "Flagged Variance",
      "Recovered",
    ])

    await expect(
      page.getByPlaceholder(/search invoices or vendors/i),
    ).toBeVisible({ timeout: LOAD })
    await expect(
      content(page).getByText("Vendor", { exact: true }).first(),
    ).toBeVisible()
    await expect(
      content(page).getByText("Dispute", { exact: true }).first(),
    ).toBeVisible()
    await expect(
      page.getByRole("button", { name: /upload invoice/i }),
    ).toBeVisible()
    await expect(page.getByRole("button", { name: /^export$/i })).toBeVisible()

    for (const label of [
      "Awaiting Review",
      "Flagged Variances",
      "Approved",
      "Disputed",
      "All",
    ]) {
      await expect(
        page.getByRole("tab", { name: new RegExp(`^${label} \\(`) }),
      ).toBeVisible()
    }

    for (const header of [
      "Invoice",
      "Vendor",
      "Date",
      "Invoiced",
      "Contract",
      "Variance",
      "Status",
    ]) {
      await expect(
        page.getByRole("columnheader", { name: header, exact: true }),
        `invoice table is missing the "${header}" column`,
      ).toBeVisible()
    }

    await expectNoErrorShell(page, "/dashboard/invoice-validation")
  })
})

test.describe("reports hub", () => {
  test("hero, filters and the report tab list render", async ({ page }) => {
    await page.goto("/dashboard/reports")

    await expectHeroStats(page, [
      "Contracts",
      "Vendors",
      "Active Schedules",
      "Last Sent",
    ])

    await expect(content(page).getByText("Filters")).toBeVisible({
      timeout: LOAD,
    })
    await expect(content(page).getByText("All Vendors")).toBeVisible()
    await expect(content(page).getByText("All Contracts")).toBeVisible()

    await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible({
      timeout: LOAD,
    })
    await expect(
      page.getByRole("tab", { name: "By Rebate Type" }),
    ).toBeVisible()
    await expect
      .poll(() => page.getByRole("tab").count(), { timeout: LOAD })
      .toBeGreaterThan(1)

    await expect(content(page).getByText("Contract Lifecycle")).toBeVisible({
      timeout: LOAD,
    })
    await expect(
      content(page).getByText("Monthly Spend & Rebate"),
    ).toBeVisible()

    await expect(
      page.getByRole("button", { name: /download pdf/i }),
    ).toBeVisible()
    await expect(
      page.getByRole("link", { name: /price discrepancy/i }),
    ).toBeVisible()

    await expectNoErrorShell(page, "/dashboard/reports")
  })
})

test.describe("alerts", () => {
  test("hero, toolbar filters and the inbox render", async ({ page }) => {
    await page.goto("/dashboard/alerts")

    await expectHeroStats(page, [
      "Off-Contract",
      "Expiring",
      "Rebates Due",
      "Total Unresolved",
    ])

    await expect(page.getByPlaceholder(/search alerts/i)).toBeVisible({
      timeout: LOAD,
    })
    await expect(content(page).getByText("All types")).toBeVisible()
    for (const severity of ["All", "High", "Medium", "Low"]) {
      await expect(
        page.getByRole("radio", { name: severity, exact: true }),
        `severity filter is missing "${severity}"`,
      ).toBeVisible()
    }
    await expect(page.getByRole("button", { name: /mark all read/i })).toBeVisible()

    const severityGroups = content(page).getByText(
      /(High|Medium|Low) priority/,
    )
    const allClear = content(page).getByRole("heading", { name: "All clear" })
    const noMatch = content(page).getByText(/no alerts match your filters/i)
    await expect(
      severityGroups.first().or(allClear).or(noMatch),
    ).toBeVisible({ timeout: LOAD })

    await expectNoErrorShell(page, "/dashboard/alerts")
  })
})

test.describe("cog data", () => {
  test("hero, control bar and tabs render", async ({ page }) => {
    await page.goto("/dashboard/cog-data")

    await expectHeroStats(page, [
      "Total Spend",
      "On-Contract",
      "Total Records",
      "Data Range",
    ])

    await expect(content(page).getByText("Date range")).toBeVisible({
      timeout: LOAD,
    })
    await expect(
      page.getByRole("button", { name: "From", exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole("button", { name: "To", exact: true }),
    ).toBeVisible()
    for (const label of [
      /mass upload/i,
      /vendor mapping/i,
      /category mapping/i,
      /match pricing/i,
      /re-run match/i,
    ]) {
      await expect(page.getByRole("button", { name: label })).toBeVisible()
    }

    for (const tab of [
      "COG Data",
      "COG Files",
      "Pricing Files",
      "Pricing List",
    ]) {
      await expect(page.getByRole("tab", { name: tab })).toBeVisible()
    }

    await expectNoErrorShell(page, "/dashboard/cog-data")
  })

  test("records table exposes its search, match-status filter and sorting", async ({
    page,
  }) => {
    await page.goto("/dashboard/cog-data")
    await expect(page.getByRole("tab", { name: "COG Data" })).toBeVisible({
      timeout: LOAD,
    })

    const poHeader = page
      .getByRole("columnheader", { name: "PO #", exact: true })
      .first()
    const empty = content(page).getByText("No COG records yet")
    await expect(poHeader.or(empty)).toBeVisible({ timeout: LOAD })

    test.skip(
      await empty.isVisible(),
      "seed has no COG records for this facility",
    )

    await expect(
      page.getByPlaceholder(/search description, vendor item, or inventory/i),
    ).toBeVisible()

    await expect(content(page).getByText("All match statuses")).toBeVisible()

    await content(page).getByText("All match statuses").click()
    await expect
      .poll(() => page.getByRole("option").count(), { timeout: LOAD })
      .toBeGreaterThan(1)
    await page.keyboard.press("Escape")

    for (const header of ["PO #", "Description", "Vendor", "Category"]) {
      await expect(
        page.getByRole("columnheader", { name: header, exact: true }).first(),
        `COG table is missing the "${header}" column`,
      ).toBeVisible()
    }

    await expect(
      content(page).getByRole("cell", { name: /^PO-/ }).first(),
      "COG rows must finish loading before the sort header is clickable",
    ).toBeVisible({ timeout: LOAD })

    const description = page
      .getByRole("columnheader", { name: "Description", exact: true })
      .first()
    await expect(description).not.toHaveAttribute("aria-sort", "ascending")
    await description.click()
    await expect(description).toHaveAttribute("aria-sort", "ascending")

    await expectNoErrorShell(page, "/dashboard/cog-data")
  })
})
