import { test, expect } from "../support/test"
import { type Page } from "@playwright/test"

type Portal = "facility" | "vendor"

const STORAGE_STATE: Record<Portal, string> = {
  facility: "tests/e2e/.auth/facility.json",
  vendor: "tests/e2e/.auth/vendor.json",
}

const NAV_MARKER: Record<Portal, string> = {
  facility: "COG Data",
  vendor: "Market Share",
}

const AUTHED_ROUTES: { portal: Portal; path: string }[] = [
  { portal: "facility", path: "/dashboard/renewals" },
  { portal: "facility", path: "/dashboard/rebate-optimizer" },
  { portal: "facility", path: "/dashboard/cog-data" },
  { portal: "facility", path: "/dashboard/case-costing" },
  { portal: "facility", path: "/dashboard/purchase-orders" },
  { portal: "facility", path: "/dashboard/reports" },
  { portal: "facility", path: "/dashboard/settings" },
  { portal: "vendor", path: "/vendor/contracts" },
  { portal: "vendor", path: "/vendor/prospective" },
  { portal: "vendor", path: "/vendor/market-share" },
  { portal: "vendor", path: "/vendor/performance" },
  { portal: "vendor", path: "/vendor/purchase-orders" },
  { portal: "vendor", path: "/vendor/invoices" },
  { portal: "vendor", path: "/vendor/settings" },
]

const routesFor = (portal: Portal) =>
  AUTHED_ROUTES.filter((r) => r.portal === portal)

async function expectAppShell(page: Page, portal: Portal) {
  await expect(page.getByRole("link", { name: /TYDEi/i }).first()).toBeVisible({
    timeout: 20_000,
  })

  const sidebarNav = page.getByRole("navigation").first()
  await expect(
    sidebarNav.getByRole("link", { name: NAV_MARKER[portal] }),
  ).toBeVisible({ timeout: 20_000 })

  await expect(
    page.locator("header").first().getByRole("button", { name: /search/i }),
  ).toBeVisible({ timeout: 20_000 })
}

async function expectNoErrorBoundary(page: Page) {
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
  await expect(page.getByText("Something broke on this page")).toHaveCount(0)
}

async function settle(page: Page, portal: Portal) {
  await expectAppShell(page, portal)
  await expect(page.locator("main").first()).toBeVisible({ timeout: 20_000 })
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {})
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const de = document.documentElement
    return Math.max(
      de.scrollWidth - de.clientWidth,
      document.body.scrollWidth - de.clientWidth,
    )
  })
}

const DESKTOP = { width: 1280, height: 900 }

for (const portal of ["facility", "vendor"] as const) {
  test.describe(`${portal} pages do not scroll horizontally`, () => {
    test.use({ storageState: STORAGE_STATE[portal] })

    for (const { path } of routesFor(portal)) {
      test(`${path} fits the viewport at ${DESKTOP.width}px`, async ({
        page,
      }) => {
        test.setTimeout(60_000)

        await page.setViewportSize(DESKTOP)
        await page.goto(path, { waitUntil: "domcontentloaded" })
        await settle(page, portal)

        const overflow = await horizontalOverflow(page)
        expect(
          overflow,
          `${path} @${DESKTOP.width}px overflows by ${overflow}px. If EVERY ` +
            `route in this file is failing it is the shell, not the page — ` +
            `check that SidebarInset (components/ui/sidebar.tsx, a VENDORED ` +
            `shadcn file that "shadcn add sidebar" overwrites) still has ` +
            `min-w-0, and that the PortalShell header grid still uses ` +
            `minmax(0,1fr) for the search column.`,
        ).toBeLessThanOrEqual(1)
      })
    }
  })
}

const CROSS_PORTAL_CASES: {
  from: Portal
  path: string
  landsOn: string
}[] = [
  { from: "facility", path: "/vendor/dashboard", landsOn: "/dashboard" },
  { from: "facility", path: "/vendor/contracts", landsOn: "/dashboard" },
  { from: "facility", path: "/vendor/invoices", landsOn: "/dashboard" },
  { from: "facility", path: "/admin/users", landsOn: "/dashboard" },
  { from: "vendor", path: "/dashboard", landsOn: "/vendor/dashboard" },
  { from: "vendor", path: "/dashboard/contracts", landsOn: "/vendor/dashboard" },
  { from: "vendor", path: "/dashboard/cog-data", landsOn: "/vendor/dashboard" },
  { from: "vendor", path: "/admin/users", landsOn: "/vendor/dashboard" },
]

for (const portal of ["facility", "vendor"] as const) {
  test.describe(`${portal} session is fenced into its own portal`, () => {
    test.use({ storageState: STORAGE_STATE[portal] })

    for (const { path, landsOn } of CROSS_PORTAL_CASES.filter(
      (c) => c.from === portal,
    )) {
      test(`${path} redirects to ${landsOn}`, async ({ page }) => {
        test.setTimeout(60_000)
        await page.goto(path, { waitUntil: "domcontentloaded" })

        await page.waitForURL((url) => url.pathname === landsOn, {
          timeout: 30_000,
        })
        expect(new URL(page.url()).pathname).toBe(landsOn)

        await expectAppShell(page, portal)
        await expectNoErrorBoundary(page)

        const foreignPrefix = `/${path.split("/")[1]}`
        await expect(
          page.locator(`nav a[href^="${foreignPrefix}"]`),
        ).toHaveCount(0)
      })
    }
  })
}

for (const portal of ["facility", "vendor"] as const) {
  test.describe(`${portal} pages render the app shell`, () => {
    test.use({ storageState: STORAGE_STATE[portal] })

    for (const { path } of routesFor(portal)) {
      test(`${path} keeps sidebar nav + global search`, async ({ page }) => {
        test.setTimeout(60_000)
        await page.goto(path, { waitUntil: "domcontentloaded" })

        expect(new URL(page.url()).pathname).toBe(path)

        await expectAppShell(page, portal)
        await expectNoErrorBoundary(page)
      })
    }
  })
}

const STALE_TAB_LINKS: {
  portal: Portal
  path: string
  fallbackTab: RegExp
}[] = [
  { portal: "vendor", path: "/vendor/prospective", fallbackTab: /^Opportunities$/ },
  {
    portal: "facility",
    path: "/dashboard/analysis/prospective",
    fallbackTab: /^Current State$/,
  },
  { portal: "facility", path: "/dashboard/case-costing", fallbackTab: /^Cases$/ },
]

for (const portal of ["facility", "vendor"] as const) {
  test.describe(`${portal} tabbed pages survive a stale ?tab=`, () => {
    test.use({ storageState: STORAGE_STATE[portal] })

    for (const { path, fallbackTab } of STALE_TAB_LINKS.filter(
      (t) => t.portal === portal,
    )) {
      test(`${path}?tab=analytics falls back instead of crashing`, async ({
        page,
      }) => {
        test.setTimeout(60_000)
        await page.goto(`${path}?tab=analytics`, {
          waitUntil: "domcontentloaded",
        })

        await expectAppShell(page, portal)
        await expectNoErrorBoundary(page)

        const tablist = page.getByRole("tablist").first()
        await expect(tablist).toBeVisible({ timeout: 20_000 })

        const selected = tablist.getByRole("tab", { selected: true })
        await expect(selected).toHaveCount(1)
        await expect(selected).toHaveAccessibleName(fallbackTab)

        await expect(page.getByRole("tabpanel").first()).toBeVisible({
          timeout: 20_000,
        })
      })
    }
  })
}

test.describe("facility analysis ?tab= deep link", () => {
  test.use({ storageState: STORAGE_STATE.facility })

  test("?tab=compare restores the Compare tab", async ({ page }) => {
    test.setTimeout(60_000)
    await page.goto("/dashboard/analysis/prospective?tab=compare", {
      waitUntil: "domcontentloaded",
    })
    await expectAppShell(page, "facility")

    await page
      .getByRole("tab", { name: /evaluate proposals/i })
      .click({ timeout: 20_000 })

    const compareTab = page.getByRole("tab", { name: /^Compare$/ })
    await expect(compareTab).toBeVisible({ timeout: 20_000 })
    await expect(compareTab).toHaveAttribute("aria-selected", "true")
  })
})

test.describe("not-found handling", () => {
  test.use({ storageState: STORAGE_STATE.facility })

  const NOT_FOUND_ROUTES = [
    { path: "/dashboard/does-not-exist", wireStatus: 404 },
    { path: "/dashboard/contracts/not-a-real-contract-id", wireStatus: 200 },
    { path: "/dashboard/contracts/not-a-real-contract-id/edit", wireStatus: 200 },
    { path: "/dashboard/contracts/not-a-real-contract-id/terms", wireStatus: 200 },
    { path: "/dashboard/purchase-orders/not-a-real-po-id", wireStatus: 200 },
    { path: "/dashboard/alerts/not-a-real-alert-id", wireStatus: 200 },
  ]

  for (const { path, wireStatus } of NOT_FOUND_ROUTES) {
    test(`${path} renders the 404 page, not an error boundary`, async ({
      page,
    }) => {
      test.setTimeout(60_000)
      const response = await page.goto(path, { waitUntil: "domcontentloaded" })

      await expect(page.getByText("404", { exact: true })).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByText("Page not found")).toBeVisible()
      await expect(page.getByRole("link", { name: /go home/i })).toBeVisible()

      await expectNoErrorBoundary(page)

      expect(response?.status()).toBe(wireStatus)
    })
  }
})
