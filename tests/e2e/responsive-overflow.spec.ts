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
