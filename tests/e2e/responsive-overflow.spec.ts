import { test, expect } from "../support/test"

const BREAKPOINTS = [
  { name: "375 phone", width: 375 },
  { name: "768 tablet portrait", width: 768 },
  { name: "1280 laptop", width: 1280 },
]

const ROUTES = [
  { role: "facility", path: "/dashboard" },
  { role: "facility", path: "/dashboard/contracts" },
  { role: "vendor", path: "/vendor/dashboard" },
  { role: "admin", path: "/admin/users" },
] as const

for (const { role, path } of ROUTES) {
  test.describe(`${path} does not scroll horizontally`, () => {
    test.use({ storageState: `tests/e2e/.auth/${role}.json` })

    for (const bp of BREAKPOINTS) {
      test(`at ${bp.name}`, async ({ page }) => {
        await page.setViewportSize({ width: bp.width, height: 900 })
        await page.goto(path, { waitUntil: "domcontentloaded" })
        await expect(page).toHaveURL(new RegExp(path.replace(/\//g, "\\/")), {
          timeout: 20_000,
        })
        await page.waitForTimeout(1200)

        const overflow = await page.evaluate(() => {
          const de = document.documentElement
          return de.scrollWidth - de.clientWidth
        })

        expect(
          overflow,
          `${path} @${bp.width}px overflows by ${overflow}px — check that ` +
            `SidebarInset still has min-w-0 and the header column is ` +
            `minmax(0,1fr)`,
        ).toBeLessThanOrEqual(1)
      })
    }
  })
}

const TAB_ROUTES = [
  { role: "facility", path: "/dashboard/settings" },
  { role: "facility", path: "/dashboard/reports" },
  { role: "facility", path: "/dashboard/contracts", firstContract: true },
  { role: "vendor", path: "/vendor/settings" },
  { role: "vendor", path: "/vendor/reports" },
  { role: "vendor", path: "/vendor/contracts", firstContract: true },
] as const

for (const route of TAB_ROUTES) {
  const firstContract = "firstContract" in route
  test.describe(`${route.path}${firstContract ? "/:id" : ""} tabs stay reachable`, () => {
    test.use({ storageState: `tests/e2e/.auth/${route.role}.json` })

    test("at 1200 wide", async ({ page }) => {
      await page.setViewportSize({ width: 1200, height: 900 })
      await page.goto(route.path, { waitUntil: "domcontentloaded" })
      if (firstContract) {
        const link = page
          .locator(`main a[href^="${route.path}/c"]`)
          .filter({ visible: true })
          .first()
        await expect(link).toBeVisible({ timeout: 20_000 })
        const href = await link.getAttribute("href")
        await page.goto(href ?? route.path, { waitUntil: "domcontentloaded" })
      }
      const list = page
        .locator("main [role=tablist]")
        .filter({ has: page.getByRole("tab", { name: firstContract ? "Overview" : /./ }) })
        .first()
      await expect(list).toBeVisible({ timeout: 20_000 })
      const unreachable = await list.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return [...el.querySelectorAll("[role=tab]")]
          .filter((tab) => {
            const r = tab.getBoundingClientRect()
            return r.left + el.scrollLeft < box.left - 1 || r.bottom > box.bottom + 1
          })
          .map((tab) => tab.textContent)
      })
      expect(unreachable).toEqual([])
    })
  })
}
