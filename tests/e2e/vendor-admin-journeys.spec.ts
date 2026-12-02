import { test, expect } from "../support/test"
import { type Locator, type Page } from "@playwright/test"

async function expectNoErrorBoundary(page: Page, where: string) {
  await expect(
    page.getByRole("heading", { name: /something went wrong/i }),
    `${where} rendered the error boundary`,
  ).toHaveCount(0)
  await expect(
    page.getByText(/application error/i),
    `${where} rendered Next's client crash screen`,
  ).toHaveCount(0)
}

test.describe("vendor portal surfaces render their own content", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  const VENDOR_SURFACES: ReadonlyArray<{
    path: string
    shell: (page: Page) => Locator
    loaded: (page: Page) => Locator
  }> = [
    {
      path: "/vendor/market-share",
      shell: (page) =>
        page.getByRole("heading", { name: "Market Share Analysis" }),
      loaded: (page) => page.getByRole("tab", { name: "Competitors" }),
    },
    {
      path: "/vendor/performance",
      shell: (page) => page.getByRole("tab", { name: "Rebate Progress" }),
      loaded: (page) => page.getByText("Avg Compliance").first(),
    },
    {
      path: "/vendor/renewals",
      shell: (page) => page.getByRole("heading", { name: "Contract Renewals" }),
      loaded: (page) =>
        page
          .getByRole("tab")
          .or(page.getByRole("heading", { name: "No Expiring Contracts" }))
          .first(),
    },
    {
      path: "/vendor/reports",
      shell: (page) => page.getByText("Generated (MTD)"),
      loaded: (page) =>
        page.getByRole("heading", { name: "Contract Performance Details" }),
    },
    {
      path: "/vendor/purchase-orders",
      shell: (page) => page.getByRole("heading", { name: "Purchase Orders" }),
      loaded: (page) => page.getByRole("tab", { name: /^Fulfilled/ }),
    },
    {
      path: "/vendor/alerts",
      shell: (page) =>
        page.getByText("Contract expirations, compliance issues, and action items"),
      loaded: (page) => page.getByText("Medium Priority", { exact: true }),
    },
  ]

  for (const surface of VENDOR_SURFACES) {
    test(`${surface.path} renders`, async ({ page }) => {
      await page.goto(surface.path)
      await expect(page).toHaveURL(new RegExp(`${surface.path}$`), {
        timeout: 20_000,
      })

      await expect(surface.shell(page)).toBeVisible({ timeout: 20_000 })
      await expect(surface.loaded(page)).toBeVisible({ timeout: 20_000 })

      await expectNoErrorBoundary(page, surface.path)
      await expect(page).toHaveURL(new RegExp(`${surface.path}$`))
    })
  }
})

test.describe("vendor settings", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  test("every tab in the strip opens its own panel", async ({ page }) => {
    await page.goto("/vendor/settings")

    await expect(page).toHaveURL(/\/vendor\/settings$/, { timeout: 20_000 })

    const tabStrip = page.getByRole("tablist").first()
    const tabs = tabStrip.getByRole("tab")
    await expect(tabs.first()).toBeVisible({ timeout: 20_000 })

    const tabCount = await tabs.count()
    expect(tabCount, "vendor settings should have a multi-tab strip").toBeGreaterThan(1)

    for (let i = 0; i < tabCount; i++) {
      const tab = tabs.nth(i)
      const label = (await tab.textContent())?.trim() || `tab #${i}`

      await tab.click()
      await expect(tab, `"${label}" did not become the selected tab`).toHaveAttribute(
        "aria-selected",
        "true",
      )

      const panelId = await tab.getAttribute("aria-controls")
      expect(panelId, `"${label}" has no aria-controls → no panel`).toBeTruthy()
      const panel = page.locator(`[id="${panelId}"]`)
      await expect(panel, `"${label}" panel never rendered`).toBeVisible({
        timeout: 20_000,
      })

      await expectNoErrorBoundary(page, `/vendor/settings → "${label}"`)
    }
  })
})

test.describe("vendor contract submission", () => {
  test.use({ storageState: "tests/e2e/.auth/vendor.json" })

  test("contracts/new renders the required submission fields", async ({
    page,
  }) => {
    await page.goto("/vendor/contracts/new")
    await expect(
      page.getByRole("heading", { name: "Submit New Contract" }),
    ).toBeVisible({ timeout: 20_000 })

    await expect(page.getByText("Contract Name *")).toBeVisible()
    await expect(page.getByText("Contract Type *")).toBeVisible()
    await expect(page.getByText("Effective Date *")).toBeVisible()
    await expect(page.getByText("Expiration Date *")).toBeVisible()

    await expect(page.getByLabel("Contract Name *")).toBeEditable()

    await expect(page.getByText("Basic Information")).toBeVisible()
    await expect(page.getByText("Contract Dates")).toBeVisible()
    await expect(page.getByText("Financial Details")).toBeVisible()

    const submit = page.getByRole("button", { name: "Submit for Review" })
    await expect(submit).toBeVisible()
    await expect(submit).toBeEnabled()

    await expectNoErrorBoundary(page, "/vendor/contracts/new")
  })
})

test.describe("admin portal", () => {
  test.use({ storageState: "tests/e2e/.auth/admin.json" })

  test("/admin lands on the dashboard and renders its stat cards", async ({
    page,
  }) => {
    await page.goto("/admin")
    await expect(page).toHaveURL(/\/admin\/dashboard/, { timeout: 20_000 })

    await expect(
      page.getByRole("heading", { name: "Admin Dashboard" }),
    ).toBeVisible({ timeout: 20_000 })

    for (const label of [
      "Total Facilities",
      "Total Vendors",
      "User Accounts",
      "Monthly Revenue",
    ]) {
      await expect(page.getByText(label), `missing stat card: ${label}`).toBeVisible({
        timeout: 20_000,
      })
    }

    await expect(page.getByText("Contracts Processed")).toBeVisible()
    await expect(page.getByText("Active Contracts")).toBeVisible()

    await expectNoErrorBoundary(page, "/admin/dashboard")
  })

  const ADMIN_SECTIONS: ReadonlyArray<{
    navLabel: string
    path: string
    url: RegExp
    heading: string
    content: (page: Page) => Locator
  }> = [
    {
      navLabel: "Facilities",
      path: "/admin/facilities",
      url: /\/admin\/facilities/,
      heading: "Facilities",
      content: (page) => page.getByText("Manage healthcare facilities and their access"),
    },
    {
      navLabel: "Payor Contracts",
      path: "/admin/payor-contracts",
      url: /\/admin\/payor-contracts/,
      heading: "Payor Contracts",
      content: (page) =>
        page.getByText(
          "Manage payor contract rates for accurate case costing reimbursement",
        ),
    },
    {
      navLabel: "Vendors",
      path: "/admin/vendors",
      url: /\/admin\/vendors/,
      heading: "Vendors",
      content: (page) => page.getByText("Manage vendor organizations and their access"),
    },
    {
      navLabel: "Billing",
      path: "/admin/billing",
      url: /\/admin\/billing/,
      heading: "Billing & Invoices",
      content: (page) => page.getByText("Manage platform billing and subscription invoices"),
    },
  ]

  for (const section of ADMIN_SECTIONS) {
    test(`sidebar → ${section.navLabel} renders content, not a redirect shell`, async ({
      page,
    }) => {
      await page.goto("/admin/dashboard")
      await expect(page).toHaveURL(/\/admin\/dashboard/, { timeout: 20_000 })

      await page
        .getByRole("navigation")
        .first()
        .getByRole("link", { name: section.navLabel, exact: true })
        .click()

      await expect(page).toHaveURL(section.url, { timeout: 20_000 })
      await expect(
        page.getByRole("heading", { name: section.heading, exact: true }),
      ).toBeVisible({ timeout: 20_000 })
      await expect(section.content(page)).toBeVisible({ timeout: 20_000 })

      await expectNoErrorBoundary(page, `/admin → ${section.navLabel}`)
      await expect(page).toHaveURL(section.url)
    })

    test(`${section.navLabel} survives a hard reload`, async ({ page }) => {
      await page.goto(section.path)
      await expect(page).toHaveURL(section.url, { timeout: 20_000 })
      await page.reload()
      await expect(page).toHaveURL(section.url, { timeout: 20_000 })
      await expect(
        page.getByRole("heading", { name: section.heading, exact: true }),
      ).toBeVisible({ timeout: 20_000 })
      await expectNoErrorBoundary(page, `${section.path} after reload`)
    })
  }
})
